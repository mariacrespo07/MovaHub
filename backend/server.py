import json
import mimetypes
import secrets
import time
import io
from database import get_connection

from datetime import datetime
from email import policy
from email.parser import BytesParser

from bson import ObjectId
from bson.errors import InvalidId
from pymongo.errors import PyMongoError

from mongodb import banco_mongo, bucket_imagens
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from auth_service import autenticar
from config import HOST, PORT, SESSAO_DURACAO

# Estruturas em memória para controle de sessão e rate limiting
SESSOES = {}
TENTATIVAS = {}
MAX_TENTATIVAS = 5
JANELA = 300  # 5 minutos em segundos

# raiz do projeto (a pasta acima de backend/), onde ficam os HTML do front
RAIZ_DIR = Path(__file__).resolve().parent.parent

# só estes tipos de arquivo podem ser entregues ao navegador
EXTENSOES_PERMITIDAS = {
    ".html", ".css", ".js",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
    ".woff", ".woff2", ".ttf",
}

# pastas que nunca devem ser acessadas pelo navegador
PASTAS_BLOQUEADAS = {"backend", "sql", ".git", "__pycache__", "node_modules", "app"}


def excedeu_tentativas(ip: str) -> bool:
    agora = time.time()
    recentes = [t for t in TENTATIVAS.get(ip, []) if agora - t < JANELA]
    TENTATIVAS[ip] = recentes
    return len(recentes) >= MAX_TENTATIVAS


class Handler(BaseHTTPRequestHandler):

    # ---------- utilitários ----------
    def _json(self, status, corpo, headers=None):
        dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")

        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(dados)))

            for k, v in (headers or {}).items():
                self.send_header(k, v)

            self.end_headers()
            self.wfile.write(dados)

        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            print("O navegador encerrou a conexão antes de receber a resposta.")

    def _sessao_atual(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        if "sessao" not in cookie:
            return None, None
        token = cookie["sessao"].value
        sessao = SESSOES.get(token)
        if not sessao or sessao["expira"] < time.time():
            SESSOES.pop(token, None)
            return None, None
        return token, sessao

    # ---------- GET ----------
    def do_GET(self):
        caminho = self.path.split("?")[0]

        if caminho == "/api/me":
            _, sessao = self._sessao_atual()
            if not sessao:
                return self._json(401, {"erro": "Não autenticado."})
            return self._json(200, sessao["dados"])

        if caminho == "/api/solicitacoes":
            return self._listar_solicitacoes()

        if caminho == "/api/fabricante/painel":
                    return self._listar_painel_fabricante()

        if caminho.startswith("/api/imagens/"):
            return self._buscar_imagem(caminho.split("/")[-1])

        if caminho == "/api/fabricantes":
            return self._listar_fabricantes()

        if caminho == "/api/fabricantes/novos":
            return self._listar_novos_fabricantes()
        

        self._servir_arquivo(caminho)

    def _servir_arquivo(self, caminho):
        if caminho == "/":
            caminho = "/index.html"

        # decodifica %20 etc. e monta o caminho dentro da raiz
        from urllib.parse import unquote
        caminho = unquote(caminho)
        arquivo = (RAIZ_DIR / caminho.lstrip("/")).resolve()

        # 1) precisa estar dentro da raiz do projeto ou em suas subpastas permitidas
        if RAIZ_DIR not in arquivo.parents and arquivo != RAIZ_DIR:
            return self.send_error(404, "Arquivo não encontrado")

        # 2) não pode estar em pasta bloqueada nem ser arquivo oculto (.gitignore, .env...)
        partes = arquivo.relative_to(RAIZ_DIR).parts
        if any(p in PASTAS_BLOQUEADAS or p.startswith(".") for p in partes):
            return self.send_error(404, "Arquivo não encontrado")

        # 3) só extensões permitidas
        if arquivo.suffix.lower() not in EXTENSOES_PERMITIDAS or not arquivo.is_file():
            return self.send_error(404, "Arquivo não encontrado")

        tipo, _ = mimetypes.guess_type(str(arquivo))
        conteudo = arquivo.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", tipo or "application/octet-stream")
        self.send_header("Content-Length", str(len(conteudo)))
        self.end_headers()
        self.wfile.write(conteudo)

    # ---------- POST ----------
    def do_POST(self):
        if self.path == "/api/login":
            return self._login()

        if self.path == "/api/logout":
            return self._logout()

        if self.path == "/api/solicitacoes":
            return self._criar_solicitacao()

        if self.path == "/api/fabricante/impressoras":
            return self._criar_impressora()

        if self.path == "/api/fabricantes/solicitar-acesso":
            return self._solicitar_acesso_fabricante()

        return self._json(404, {"erro": "Rota não encontrada."})


    def do_PUT(self):
        partes = self.path.strip("/").split("/")

        if len(partes) == 4 and partes[0] == "api":

            if partes[1] == "solicitacoes":

                if partes[3] == "aceitar":
                    return self._aceitar_solicitacao(partes[2])

                if partes[3] == "cancelar":
                    return self._cancelar_solicitacao(partes[2])

                if partes[3] == "match":
                    return self._solicitar_match(partes[2])

                if partes[3] == "pronto":
                    return self._marcar_solicitacao_pronta(partes[2])

            if partes[1] == "fabricantes":

                if partes[3] == "aprovar":
                    return self._aprovar_fabricante(partes[2])

                if partes[3] == "recusar":
                    return self._recusar_fabricante(partes[2])

        return self._json(404, {"erro": "Rota não encontrada."})

    def _solicitar_acesso_fabricante(self):
        conexao = None
        cursor = None

        try:
            tamanho = int(self.headers.get("Content-Length", 0))

            if tamanho <= 0 or tamanho > 100000:
                return self._json(400, {"erro": "Dados inválidos."})

            dados = json.loads(self.rfile.read(tamanho).decode("utf-8"))

            nome = dados.get("nome", "").strip()
            email = dados.get("email", "").strip().lower()
            senha = dados.get("senha", "")
            telefone = "".join(filter(str.isdigit, dados.get("telefone", "")))
            tipo = dados.get("tipo", "")
            organizacao = dados.get("organizacao", "").strip()
            cnpj = "".join(filter(str.isdigit, dados.get("cnpj", "")))
            cidade = dados.get("cidade", "").strip()

            if not all([nome, email, senha, telefone, tipo, organizacao, cnpj, cidade]):
                return self._json(400, {"erro": "Preencha todos os campos obrigatórios."})

            if len(senha) < 8:
                return self._json(400, {"erro": "A senha deve ter pelo menos 8 caracteres."})

            if len(cnpj) != 14:
                return self._json(400, {"erro": "CNPJ inválido."})

            if len(telefone) not in (10, 11):
                return self._json(400, {"erro": "Telefone inválido."})

            tipos_validos = {
                "fablab-universitario": "fablab",
                "empresa": "empresa"
            }

            tipo_fabricante = tipos_validos.get(tipo)

            if not tipo_fabricante:
                return self._json(400, {"erro": "Tipo de fabricante inválido."})

            conexao = get_connection()
            cursor = conexao.cursor()

            # Verifica se o e-mail já está cadastrado
            cursor.execute(
                "SELECT id_usuario FROM usuario WHERE email = %s",
                (email,)
            )

            if cursor.fetchone():
                return self._json(409, {"erro": "Este e-mail já está cadastrado."})

            # Verifica se o CNPJ já está cadastrado
            cursor.execute(
                "SELECT id_fabricante FROM fabricante WHERE cnpj_fabricante = %s",
                (cnpj,)
            )

            if cursor.fetchone():
                return self._json(409, {"erro": "Este CNPJ já está cadastrado."})

            # Cria o usuário como inativo até a aprovação da AACD
            cursor.execute("""
                INSERT INTO usuario (
                    nome_usuario,
                    email,
                    senha_usuario,
                    tipo,
                    status_usuario
                )
                VALUES (%s, %s, %s, 'fabricante', 'inativo')
            """, (nome, email, senha))

            id_usuario = cursor.lastrowid

            # Cria o cadastro do fabricante como pendente
            cursor.execute("""
                INSERT INTO fabricante (
                    razao_social,
                    cnpj_fabricante,
                    telefone_fabricante,
                    email_fabricante,
                    tipo_fabricante,
                    cidade_uf,
                    status_fabricante
                )
                VALUES (%s, %s, %s, %s, %s, %s, 'pendente')
            """, (
                organizacao,
                cnpj,
                telefone,
                email,
                tipo_fabricante,
                cidade
            ))

            id_fabricante = cursor.lastrowid

            # Vincula o responsável ao fabricante como administrador
            cursor.execute("""
                INSERT INTO fabricante_usuario (
                    cargo,
                    id_usuario,
                    id_fabricante,
                    administrador
                )
                VALUES ('Administrador', %s, %s, TRUE)
            """, (id_usuario, id_fabricante))

            conexao.commit()

            return self._json(201, {
                "mensagem": "Solicitação enviada com sucesso."
            })

        except Exception as erro:
            if conexao:
                conexao.rollback()

            print("Erro ao solicitar acesso de fabricante:", erro)
            return self._json(500, {
                "erro": "Não foi possível enviar a solicitação."
            })

        finally:
            if cursor:
                cursor.close()

            if conexao:
                conexao.close()
    
    def _login(self):
        ip = self.client_address[0]
        if excedeu_tentativas(ip):
            return self._json(429, {"erro": "Muitas tentativas. Aguarde alguns minutos."})

        try:
            tamanho = int(self.headers.get("Content-Length", 0))
            if tamanho <= 0 or tamanho > 10_000:
                raise ValueError
            corpo = json.loads(self.rfile.read(tamanho))
            email = str(corpo.get("email", "")).strip().lower()
            senha = str(corpo.get("senha", ""))
            tipo = str(corpo.get("tipo", ""))
        except (ValueError, json.JSONDecodeError):
            return self._json(400, {"erro": "Requisição inválida."})

        if not email or not senha:
            return self._json(400, {"erro": "Informe e-mail e senha."})

        try:
            dados, erro = autenticar(email, senha, tipo)
        except Exception as e:  # erro de banco, etc.
            print("Erro no login:", e)
            return self._json(500, {"erro": "Erro interno. Tente novamente."})

        if erro:
            TENTATIVAS.setdefault(ip, []).append(time.time())
            return self._json(401, {"erro": erro})

        TENTATIVAS.pop(ip, None)
        token = secrets.token_urlsafe(32)
        SESSOES[token] = {"dados": dados, "expira": time.time() + SESSAO_DURACAO}

        cookie = (f"sessao={token}; HttpOnly; SameSite=Strict; Path=/; "
                  f"Max-Age={SESSAO_DURACAO}")
        self._json(200, {"ok": True, "redirect": dados["redirect"], "nome": dados["nome"]},
                   headers={"Set-Cookie": cookie})

    def _logout(self):
        token, _ = self._sessao_atual()
        if token:
            SESSOES.pop(token, None)
        self._json(200, {"ok": True},
                   headers={"Set-Cookie": "sessao=; HttpOnly; Path=/; Max-Age=0"})

    @staticmethod
    def ler_dados_multipart(handler):
        """
        Lê o FormData enviado pelo JavaScript.
        Retorna os dados JSON e a lista de imagens.
        """

        tamanho = int(handler.headers.get("Content-Length", 0))

        # 25 MB para arquivos + margem para os demais dados
        if tamanho <= 0 or tamanho > 27_000_000:
            raise ValueError("Tamanho da requisição inválido.")

        content_type = handler.headers.get("Content-Type", "")

        if "multipart/form-data" not in content_type:
            raise ValueError("Formato da requisição inválido.")

        corpo = handler.rfile.read(tamanho)

        mensagem = BytesParser(policy=policy.default).parsebytes(
            b"Content-Type: " + content_type.encode("utf-8") +
            b"\r\nMIME-Version: 1.0\r\n\r\n" + corpo
        )

        dados = None
        imagens = []

        for parte in mensagem.iter_parts():

            nome = parte.get_param(
                "name",
                header="content-disposition"
            )

            conteudo = parte.get_payload(decode=True) or b""

            if nome == "dados":

                try:
                    dados = json.loads(conteudo.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    raise ValueError("Os dados da solicitação são inválidos.")

            elif nome == "imagens" and conteudo:

                imagens.append({
                    "nome": parte.get_filename() or "imagem",
                    "tipo": parte.get_content_type(),
                    "conteudo": conteudo
                })

        if not isinstance(dados, dict):
            raise ValueError("Os dados da solicitação não foram enviados.")

        if len(imagens) > 5:
            raise ValueError("É permitido enviar até 5 imagens.")

        tipos_permitidos = {
            "image/jpeg",
            "image/png",
            "image/webp"
        }

        for imagem in imagens:

            if imagem["tipo"] not in tipos_permitidos:
                raise ValueError("Formato de imagem não permitido.")

            if len(imagem["conteudo"]) > 5 * 1024 * 1024:
                raise ValueError("Cada imagem pode ter no máximo 5 MB.")

        return dados, imagens

    def _aprovar_fabricante(self, id_fabricante):
        token, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Faça login novamente."})

        if sessao["dados"].get("tipo") != "aacd":
            return self._json(403, {"erro": "Apenas a AACD pode aprovar fabricantes."})

        conexao = None
        cursor = None

        try:
            id_fabricante = int(id_fabricante)

            conexao = get_connection()
            cursor = conexao.cursor()

            cursor.execute("""
                UPDATE fabricante
                SET status_fabricante = 'aprovado'
                WHERE id_fabricante = %s
                AND status_fabricante = 'pendente'
            """, (id_fabricante,))

            if cursor.rowcount == 0:
                conexao.rollback()
                return self._json(404, {
                    "erro": "Fabricante não encontrado ou não está pendente."
                })

            cursor.execute("""
                UPDATE usuario u
                JOIN fabricante_usuario fu
                    ON fu.id_usuario = u.id_usuario
                SET u.status_usuario = 'ativo'
                WHERE fu.id_fabricante = %s
            """, (id_fabricante,))

            conexao.commit()

            return self._json(200, {
                "mensagem": "Fabricante aprovado com sucesso."
            })

        except ValueError:
            return self._json(400, {"erro": "ID de fabricante inválido."})

        except Exception as erro:
            if conexao:
                conexao.rollback()

            print("Erro ao aprovar fabricante:", erro)
            return self._json(500, {"erro": "Não foi possível aprovar o fabricante."})

        finally:
            if cursor:
                cursor.close()
            if conexao:
                conexao.close()

    def _recusar_fabricante(self, id_fabricante):
        token, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Faça login novamente."})

        if sessao["dados"].get("tipo") != "aacd":
            return self._json(403, {"erro": "Apenas a AACD pode recusar fabricantes."})

        conexao = None
        cursor = None

        try:
            id_fabricante = int(id_fabricante)

            conexao = get_connection()
            cursor = conexao.cursor()

            cursor.execute("""
                UPDATE fabricante
                SET status_fabricante = 'recusado'
                WHERE id_fabricante = %s
                AND status_fabricante = 'pendente'
            """, (id_fabricante,))

            if cursor.rowcount == 0:
                conexao.rollback()
                return self._json(404, {
                    "erro": "Fabricante não encontrado ou não está pendente."
                })

            conexao.commit()

            return self._json(200, {
                "mensagem": "Fabricante recusado com sucesso."
            })

        except ValueError:
            return self._json(400, {"erro": "ID de fabricante inválido."})

        except Exception as erro:
            if conexao:
                conexao.rollback()

            print("Erro ao recusar fabricante:", erro)
            return self._json(500, {"erro": "Não foi possível recusar o fabricante."})

        finally:
            if cursor:
                cursor.close()
            if conexao:
                conexao.close()        

    @staticmethod
    def serializar_solicitacao(documento):
        """
        Converte os dados do MongoDB para JSON,
        mantendo os nomes esperados pelo JavaScript.
        """

        return {
            "id": str(documento["_id"]),
            "paciente": documento["paciente"],
            "tipoProtese": documento["tipoProtese"],
            "urgencia": documento["urgencia"],
            "status": documento["status"],
            "fabricante": documento.get("fabricante"),
            "idImpressora": str(documento["id_impressora"]) if documento.get("id_impressora") else None,
            "impressora": documento.get("nome_impressora"),
            "prazo": documento.get("prazo"),
            "material": documento.get("material"),
            "tipoFilamento": documento.get("tipoFilamento"),
            "tempoEstimadoMin": documento.get("tempoEstimadoMin"),
            "filamentoGramas": documento.get("filamentoGramas"),
            "imagens": [
                str(imagem["id"]) for imagem in documento.get("imagens", [])
            ],
            "dataCriacao": documento["dataCriacao"].isoformat(),

        }

    def _cancelar_solicitacao(self, id_solicitacao):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "aacd":
            return self._json(403, {"erro": "Acesso permitido somente à AACD."})

        vinculo = dados_usuario.get("vinculo") or {}
        id_funcionario = vinculo.get("id_funcionario_aacd")

        if not id_funcionario:
            return self._json(403, {"erro": "Vínculo AACD não encontrado."})

        try:
            object_id = ObjectId(id_solicitacao)

            agora = datetime.now()

            resultado = banco_mongo.solicitacoes.update_one(
                {
                    "_id": object_id,
                    "id_funcionario_mysql": id_funcionario,
                    "status": "ATIVA"
                },
                {
                    "$set": {
                        "status": "CANCELADA"
                    },
                    "$push": {
                        "historico": {
                            "status": "CANCELADA",
                            "data": agora,
                            "descricao": "Solicitação cancelada pelo funcionário da AACD."
                        }
                    }
                }
            )

            if resultado.modified_count == 0:
                return self._json(409, {
                    "erro": "Solicitação não encontrada ou não pode mais ser cancelada."
                })

            return self._json(200, {
                "ok": True,
                "mensagem": "Solicitação cancelada com sucesso."
            })

        except InvalidId:
            return self._json(400, {"erro": "Identificador inválido."})

        except PyMongoError as erro:
            print("Erro ao cancelar solicitação:", erro)
            return self._json(500, {
                "erro": "Não foi possível cancelar a solicitação."
            })

    def _listar_solicitacoes(self):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "aacd":
            return self._json(403, {"erro": "Acesso permitido somente à AACD."})

        vinculo = dados_usuario.get("vinculo") or {}
        id_funcionario = vinculo.get("id_funcionario_aacd")

        if not id_funcionario:
            return self._json(403, {"erro": "Vínculo AACD não encontrado."})

        try:

            documentos = banco_mongo.solicitacoes.find(
                {
                    "id_funcionario_mysql": id_funcionario
                }
            ).sort("dataCriacao", -1)

            resultado = [
                self.serializar_solicitacao(documento)
                for documento in documentos
            ]

            return self._json(200, resultado)

        except PyMongoError as erro:

            print("Erro ao listar solicitações:", erro)

            return self._json(
                500,
                {"erro": "Não foi possível consultar as solicitações."}
            )

    def _listar_painel_fabricante(self):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "fabricante":
            return self._json(403, {"erro": "Acesso permitido somente aos fabricantes."})

        vinculos = dados_usuario.get("vinculos") or []
        if not vinculos or not vinculos[0].get("id_fabricante"):
            return self._json(403, {"erro": "Vínculo com fabricante não encontrado."})
        
        id_fabricante = vinculos[0]["id_fabricante"]

        try:

            documentos = banco_mongo.solicitacoes.find(
                {
                    "status": "ATIVA",
                    "$or": [
                        {"id_fabricante_mysql": id_fabricante},
                        {"id_fabricante_mysql": None}
                    ]
                }
            ).sort("dataCriacao", -1)

            pedidos = [
                self.serializar_solicitacao(documento)
                for documento in documentos
            ]

            documentos_producao = banco_mongo.solicitacoes.find(
                {
                    "status": "EM_PRODUCAO",
                    "id_fabricante_mysql": id_fabricante
                }
            ).sort("dataCriacao", -1)

            producao = [
                self.serializar_solicitacao(documento)
                for documento in documentos_producao
            ]

            documentos_impressoras = banco_mongo.impressoras.find(
                {"id_fabricante_mysql": id_fabricante}
            )

            impressoras = [
                {
                    "id": str(impressora["_id"]),
                    "nome": impressora["nome"],
                    "marca": impressora.get("marca"),
                    "modelo": impressora.get("modelo"),
                    "tecnologia": impressora.get("tecnologia"),
                    "materiais": impressora.get("materiais", []),
                    "status": impressora.get("status", "LIVRE")
                }
                for impressora in documentos_impressoras
            ]

            return self._json(200, {
                "pedidos": pedidos,
                "producao": producao,
                "impressoras": impressoras
            })

        except PyMongoError as erro:

            print("Erro ao listar pedidos do fabricante:", erro)

            return self._json(
                500,
                {"erro": "Não foi possível consultar os pedidos."}
            )
            

        except PyMongoError as erro:

            print("Erro ao listar pedidos do fabricante:", erro)

            return self._json(
                500,
                {"erro": "Não foi possível consultar os pedidos."}
            )

    def _listar_fabricantes(self):

        conexao = None
        cursor = None

        try:
            conexao = get_connection()
            cursor = conexao.cursor(dictionary=True)

            cursor.execute("""
                SELECT
                    id_fabricante AS id,
                    razao_social AS nome,
                    tipo_fabricante AS tipo,
                    cidade_uf
                FROM fabricante
                ORDER BY razao_social
            """)

            fabricantes = cursor.fetchall()

            for fabricante in fabricantes:
                cidade_uf = fabricante.pop("cidade_uf", None)

                if cidade_uf:
                    partes = cidade_uf.rsplit("-", 1)
                    fabricante["cidade"] = partes[0].strip()

                    if len(partes) > 1:
                        fabricante["uf"] = partes[1].strip()

                else:
                    fabricante["cidade"] = None
                    fabricante["uf"] = None

                fabricante["disponivel"] = None
                fabricante["impressorasTotal"] = 0
                fabricante["impressorasLivres"] = 0
                fabricante["materiais"] = []

            return self._json(200, fabricantes)

        except Exception as erro:
            print("Erro ao listar fabricantes:", erro)
            return self._json(500, {
                "erro": "Não foi possível consultar os fabricantes."
            })

        finally:
            if cursor:
                cursor.close()

            if conexao:
                conexao.close()

    def _listar_novos_fabricantes(self):
        conexao = None
        cursor = None

        try:
            conexao = get_connection()
            cursor = conexao.cursor(dictionary=True)

            cursor.execute("""
                SELECT
                    id_fabricante,
                    razao_social,
                    cnpj_fabricante,
                    telefone_fabricante,
                    email_fabricante,
                    tipo_fabricante,
                    cidade_uf
                FROM fabricante
                WHERE status_fabricante = 'pendente'
                ORDER BY id_fabricante DESC
            """)

            fabricantes = cursor.fetchall()

            return self._json(200, {"fabricantes": fabricantes})

        except Exception as erro:
            print("Erro ao listar novos fabricantes:", erro)
            return self._json(500, {"erro": "Não foi possível listar os novos fabricantes."})

        finally:
            if cursor:
                cursor.close()
            if conexao:
                conexao.close()
            
    def _aceitar_solicitacao(self, id_solicitacao):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "fabricante":
            return self._json(403, {"erro": "Acesso permitido somente aos fabricantes."})

        vinculos = dados_usuario.get("vinculos") or []

        if not vinculos or not vinculos[0].get("id_fabricante"):
            return self._json(403, {"erro": "Vínculo com fabricante não encontrado."})

        id_fabricante = vinculos[0]["id_fabricante"]

        try:
            tamanho = int(self.headers.get("Content-Length", 0))

            if tamanho <= 0 or tamanho > 10_000:
                raise ValueError("Dados inválidos.")

            dados = json.loads(self.rfile.read(tamanho))

            id_impressora = dados.get("id_impressora")

            if not id_impressora:
                raise ValueError("Selecione uma impressora.")

            object_id_solicitacao = ObjectId(id_solicitacao)
            object_id_impressora = ObjectId(id_impressora)

            solicitacao = banco_mongo.solicitacoes.find_one({
                "_id": object_id_solicitacao,
                "status": "ATIVA",
                "$or": [
                    {"id_fabricante_mysql": id_fabricante},
                    {"id_fabricante_mysql": None}
                ]
            })

            if not solicitacao:
                return self._json(409, {
                    "erro": "Esta solicitação não está mais disponível."
                })

            impressora = banco_mongo.impressoras.find_one({
                "_id": object_id_impressora,
                "id_fabricante_mysql": id_fabricante,
                "status": "LIVRE"
            })

            if not impressora:
                return self._json(409, {
                    "erro": "Esta impressora não está mais disponível."
                })

            if solicitacao.get("material") not in impressora.get("materiais", []):
                return self._json(422, {
                    "erro": "A impressora não é compatível com o material solicitado."
                })

            agora = datetime.now()

            # Reserva a impressora para este pedido.
            reserva = banco_mongo.impressoras.update_one(
                {
                    "_id": object_id_impressora,
                    "id_fabricante_mysql": id_fabricante,
                    "status": "LIVRE"
                },
                {
                    "$set": {
                        "status": "OCUPADA",
                        "id_solicitacao_em_producao": object_id_solicitacao
                    }
                }
            )

            if reserva.modified_count == 0:
                return self._json(409, {
                    "erro": "Esta impressora já está sendo utilizada."
                })

            # Atualiza a solicitação e registra a impressora escolhida.
            resultado = banco_mongo.solicitacoes.update_one(
                {
                    "_id": object_id_solicitacao,
                    "status": "ATIVA",
                    "$or": [
                        {"id_fabricante_mysql": id_fabricante},
                        {"id_fabricante_mysql": None}
                    ]
                },
                {
                    "$set": {
                        "status": "EM_PRODUCAO",
                        "id_fabricante_mysql": id_fabricante,
                        "id_impressora": object_id_impressora,
                        "nome_impressora": impressora["nome"]
                    },
                    "$push": {
                        "historico": {
                            "status": "EM_PRODUCAO",
                            "data": agora,
                            "descricao": (
                                f"Solicitação aceita pelo fabricante. "
                                f"Impressora utilizada: {impressora['nome']}."
                            )
                        }
                    }
                }
            )

            if resultado.modified_count == 0:

                # Se o pedido não pôde ser aceito, libera a impressora novamente.
                banco_mongo.impressoras.update_one(
                    {
                        "_id": object_id_impressora,
                        "id_solicitacao_em_producao": object_id_solicitacao
                    },
                    {
                        "$set": {"status": "LIVRE"},
                        "$unset": {"id_solicitacao_em_producao": ""}
                    }
                )

                return self._json(409, {
                    "erro": "Esta solicitação não está mais disponível."
                })

            return self._json(200, {
                "ok": True,
                "mensagem": "Solicitação aceita e impressora vinculada à produção."
            })

        except (InvalidId, TypeError):
            return self._json(400, {"erro": "Identificador inválido."})

        except (ValueError, json.JSONDecodeError) as erro:
            return self._json(400, {"erro": str(erro)})

        except PyMongoError as erro:
            print("Erro ao aceitar solicitação:", erro)
            return self._json(500, {
                "erro": "Não foi possível aceitar a solicitação."
            })

    def _marcar_solicitacao_pronta(self, id_solicitacao):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "fabricante":
            return self._json(403, {
                "erro": "Acesso permitido somente aos fabricantes."
            })

        vinculos = dados_usuario.get("vinculos") or []

        if not vinculos or not vinculos[0].get("id_fabricante"):
            return self._json(403, {
                "erro": "Vínculo com fabricante não encontrado."
            })

        id_fabricante = vinculos[0]["id_fabricante"]

        try:
            object_id = ObjectId(id_solicitacao)

            agora = datetime.now()

            solicitacao = banco_mongo.solicitacoes.find_one_and_update(
                {
                    "_id": object_id,
                    "id_fabricante_mysql": id_fabricante,
                    "status": "EM_PRODUCAO"
                },
                {
                    "$set": {
                        "status": "CONCLUIDA"
                    },
                    "$push": {
                        "historico": {
                            "status": "CONCLUIDA",
                            "data": agora,
                            "descricao": "Pedido concluído pelo fabricante."
                        }
                    }
                },
                return_document=False
            )

            if not solicitacao:
                return self._json(409, {
                    "erro": "Pedido não encontrado ou não está em produção."
                })

            id_impressora = solicitacao.get("id_impressora")

            if id_impressora:
                banco_mongo.impressoras.update_one(
                    {
                        "_id": id_impressora,
                        "id_fabricante_mysql": id_fabricante,
                        "id_solicitacao_em_producao": object_id
                    },
                    {
                        "$set": {
                            "status": "LIVRE"
                        },
                        "$unset": {
                            "id_solicitacao_em_producao": ""
                        }
                    }
                )

            return self._json(200, {
                "ok": True,
                "mensagem": "Pedido marcado como pronto."
            })

        except InvalidId:
            return self._json(400, {
                "erro": "Identificador inválido."
            })

        except PyMongoError as erro:
            print("Erro ao marcar pedido como pronto:", erro)
            return self._json(500, {
                "erro": "Não foi possível atualizar o pedido."
            })
    
    def _solicitar_match(self, id_solicitacao):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "aacd":
            return self._json(403, {
                "erro": "Acesso permitido somente à AACD."
            })

        vinculo = dados_usuario.get("vinculo") or {}
        id_funcionario = vinculo.get("id_funcionario_aacd")

        if not id_funcionario:
            return self._json(403, {
                "erro": "Vínculo com funcionário AACD não encontrado."
            })

        try:
            tamanho = int(self.headers.get("Content-Length", 0))

            if tamanho <= 0 or tamanho > 10_000:
                raise ValueError("Dados inválidos.")

            dados = json.loads(self.rfile.read(tamanho))

            id_fabricante = dados.get("id_fabricante")
            id_fabricante = int(id_fabricante)

            if not id_fabricante:
                raise ValueError("Selecione um fabricante.")

            object_id_solicitacao = ObjectId(id_solicitacao)

            # Verifica se o fabricante existe no MySQL.
            conexao = get_connection()
            cursor = conexao.cursor()

            cursor.execute(
                "SELECT razao_social FROM fabricante WHERE id_fabricante = %s",
                (id_fabricante,)
            )

            fabricante = cursor.fetchone()

            cursor.close()
            conexao.close()

            if not fabricante:
                return self._json(404, {
                    "erro": "Fabricante não encontrado."
                })

            nome_fabricante = fabricante[0]

            agora = datetime.now()

            resultado = banco_mongo.solicitacoes.update_one(
                {
                    "_id": object_id_solicitacao,
                    "id_funcionario_mysql": id_funcionario,
                    "status": "ATIVA",
                    "$or": [
                        {"id_fabricante_mysql": None},
                        {"id_fabricante_mysql": {"$exists": False}}
                    ]
                },
                {
                    "$set": {
                        "id_fabricante_mysql": id_fabricante,
                        "fabricante": nome_fabricante
                    },
                    "$push": {
                        "historico": {
                            "status": "ATIVA",
                            "data": agora,
                            "descricao": (
                                f"Solicitação encaminhada pela AACD "
                                f"para o fabricante {nome_fabricante}."
                            )
                        }
                    }
                }
            )

            if resultado.modified_count == 0:
                return self._json(409, {
                    "erro": (
                        "A solicitação não está mais disponível "
                        "ou não pertence ao funcionário logado."
                    )
                })

            return self._json(200, {
                "ok": True,
                "mensagem": "Solicitação encaminhada ao fabricante."
            })

        except (InvalidId, TypeError):
            return self._json(400, {
                "erro": "Identificador inválido."
            })

        except (ValueError, json.JSONDecodeError) as erro:
            return self._json(400, {"erro": str(erro)})

        except PyMongoError as erro:
            print("Erro ao solicitar match:", erro)
            return self._json(500, {
                "erro": "Não foi possível solicitar o match."
            })

        except Exception as erro:
            print("Erro ao solicitar match:", erro)
            return self._json(500, {
                "erro": "Não foi possível solicitar o match."
            })


    def _criar_impressora(self):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "fabricante":
            return self._json(403, {"erro": "Acesso permitido somente aos fabricantes."})

        vinculos = dados_usuario.get("vinculos") or []

        if not vinculos or not vinculos[0].get("id_fabricante"):
            return self._json(403, {"erro": "Vínculo com fabricante não encontrado."})

        id_fabricante = vinculos[0]["id_fabricante"]

        try:
            tamanho = int(self.headers.get("Content-Length", 0))

            if tamanho <= 0 or tamanho > 10_000:
                raise ValueError("Dados da impressora inválidos.")

            dados = json.loads(self.rfile.read(tamanho))

            nome = str(dados.get("nome", "")).strip()
            tecnologia = str(dados.get("tecnologia", "")).strip()
            materiais = dados.get("materiais", [])
            status = str(dados.get("status", "LIVRE")).upper()

            if not nome or not tecnologia:
                raise ValueError("Informe o nome e a tecnologia da impressora.")

            if not isinstance(materiais, list) or not materiais:
                raise ValueError("Selecione pelo menos um material.")

            if status not in {"LIVRE", "OCUPADA", "MANUTENCAO"}:
                raise ValueError("Status da impressora inválido.")

            impressora = {
                "id_fabricante_mysql": id_fabricante,
                "nome": nome,
                "marca": dados.get("marca"),
                "modelo": dados.get("modelo"),
                "tecnologia": tecnologia,
                "materiais": materiais,
                "volumeXmm": dados.get("volumeXmm"),
                "volumeYmm": dados.get("volumeYmm"),
                "volumeZmm": dados.get("volumeZmm"),
                "diametroBicoMm": dados.get("diametroBicoMm"),
                "status": status,
                "dataCriacao": datetime.now()
            }

            resultado = banco_mongo.impressoras.insert_one(impressora)

            return self._json(201, {
                "ok": True,
                "mensagem": "Impressora cadastrada com sucesso.",
                "id": str(resultado.inserted_id)
            })

        except (ValueError, json.JSONDecodeError) as erro:
            return self._json(400, {"erro": str(erro)})

        except PyMongoError as erro:
            print("Erro ao cadastrar impressora:", erro)
            return self._json(500, {"erro": "Não foi possível cadastrar a impressora."})

    def _buscar_imagem(self, id_imagem):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        try:

            object_id = ObjectId(id_imagem)

            arquivo = bucket_imagens.open_download_stream(object_id)

            conteudo = arquivo.read()

            self.send_response(200)
            self.send_header(
                "Content-Type",
                arquivo.metadata.get("contentType", "application/octet-stream")
            )
            self.send_header("Content-Length", str(len(conteudo)))
            self.send_header("Cache-Control", "private, no-store")
            self.end_headers()
            self.wfile.write(conteudo)

        except (InvalidId, Exception) as erro:

            print("Erro ao buscar imagem:", erro)

            return self._json(404, {"erro": "Imagem não encontrada."})

    def _criar_solicitacao(self):

        _, sessao = self._sessao_atual()

        if not sessao:
            return self._json(401, {"erro": "Não autenticado."})

        dados_usuario = sessao["dados"]

        if dados_usuario.get("tipo") != "aacd":
            return self._json(403, {"erro": "Acesso permitido somente à AACD."})

        vinculo = dados_usuario.get("vinculo") or {}
        id_funcionario = vinculo.get("id_funcionario_aacd")

        if not id_funcionario:
            return self._json(403, {"erro": "Vínculo AACD não encontrado."})

        arquivos_salvos = []

        try:

            dados, imagens = self.ler_dados_multipart(self)

            paciente = str(dados.get("paciente", "")).strip()
            tipo_protese = str(dados.get("tipoProtese", "")).strip()
            urgencia = str(dados.get("urgencia", "")).upper()
            material = str(dados.get("material", "")).strip()

            if not paciente or not tipo_protese or not material:
                return self._json(
                    400,
                    {"erro": "Preencha o paciente, a prótese e o material."}
                )

            if urgencia not in {"ALTA", "MEDIA", "BAIXA"}:
                return self._json(400, {"erro": "Urgência inválida."})

            prazo = dados.get("prazo") or None

            if prazo:
                datetime.strptime(prazo, "%Y-%m-%d")

            tempo = dados.get("tempoEstimadoMin")
            filamento = dados.get("filamentoGramas")

            if tempo is not None:
                tempo = int(tempo)
                if tempo <= 0:
                    raise ValueError("Tempo estimado inválido.")

            if filamento is not None:
                filamento = float(filamento)
                if filamento <= 0:
                    raise ValueError("Quantidade de filamento inválida.")

            # Salva as imagens no GridFS
            referencias_imagens = []

            for imagem in imagens:

                imagem_id = bucket_imagens.upload_from_stream(
                    imagem["nome"],
                    io.BytesIO(imagem["conteudo"]),
                    metadata={
                        "contentType": imagem["tipo"],
                        "id_funcionario_mysql": id_funcionario
                    }
                )

                arquivos_salvos.append(imagem_id)

                referencias_imagens.append({
                    "id": imagem_id,
                    "nome": imagem["nome"],
                    "tipo": imagem["tipo"]
                })

            agora = datetime.now()

            solicitacao = {
                "id_funcionario_mysql": id_funcionario,
                "id_unidade_aacd_mysql": vinculo.get("id_unidade"),
                "paciente": paciente,
                "tipoProtese": tipo_protese,
                "urgencia": urgencia,
                "prazo": prazo,
                "material": material,
                "tipoFilamento": dados.get("tipoFilamento"),
                "tempoEstimadoMin": tempo,
                "filamentoGramas": filamento,
                "imagens": referencias_imagens,
                "fabricante": None,
                "status": "ATIVA",
                "dataCriacao": agora,
                "historico": [
                    {
                        "status": "ATIVA",
                        "data": agora,
                        "descricao": "Solicitação criada pela AACD."
                    }
                ]
            }

            resultado = banco_mongo.solicitacoes.insert_one(solicitacao)

            solicitacao["_id"] = resultado.inserted_id

            return self._json(
                201,
                {
                    "ok": True,
                    "mensagem": "Solicitação criada com sucesso.",
                    "solicitacao": self.serializar_solicitacao(solicitacao)
                }
            )

        except ValueError as erro:

            for arquivo_id in arquivos_salvos:
                bucket_imagens.delete(arquivo_id)

            return self._json(400, {"erro": str(erro)})

        except Exception as erro:

            for arquivo_id in arquivos_salvos:
                try:
                    bucket_imagens.delete(arquivo_id)
                except Exception:
                    pass

            print("Erro ao criar solicitação:", erro)

            return self._json(
                500,
                {"erro": "Não foi possível salvar a solicitação."}
            )


if __name__ == "__main__":
    print("Raiz do projeto:", RAIZ_DIR)
    servidor = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Servidor rodando em http://{HOST}:{PORT}")
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado.")