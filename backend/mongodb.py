
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from gridfs import GridFSBucket

# Conexão com o MongoDB local
MONGO_URI = "mongodb://localhost:27017/"

cliente_mongo = MongoClient(
    MONGO_URI,
    serverSelectionTimeoutMS=5000
)

# Banco do projeto
banco_mongo = cliente_mongo["movahub"]

# Armazenamento de imagens usando GridFS
bucket_imagens = GridFSBucket(
    banco_mongo,
    bucket_name="imagens_solicitacoes"
)


# Testa a conexão
def testar_conexao_mongo():
    try:
        cliente_mongo.admin.command("ping")
        print("Conexão com MongoDB realizada com sucesso!")
        return True

    except PyMongoError as erro:
        print("Erro ao conectar com MongoDB:", erro)
        return False


# Cria as coleções
def criar_colecoes():
    nomes = [
        "impressoras",
        "materiais",
        "historico_solicitacoes",
        "arquivos_3d",
        "solicitacoes"
    ]

    try:
        existentes = banco_mongo.list_collection_names()

        for nome in nomes:
            if nome not in existentes:
                banco_mongo.create_collection(nome)
                print(f"Coleção '{nome}' criada!")
            else:
                print(f"Coleção '{nome}' já existe.")

        return True

    except PyMongoError as erro:
        print("Erro ao criar coleções:", erro)
        return False


# Cria índices para otimizar consultas
def criar_indices():
    try:
        # Impressoras
        banco_mongo.impressoras.create_index(
            "id_fabricante_mysql"
        )

        banco_mongo.impressoras.create_index(
            [("status", 1), ("tecnologia", 1)]
        )

        # Materiais
        banco_mongo.materiais.create_index("nome")

        # Solicitações
        banco_mongo.solicitacoes.create_index(
            "id_funcionario_mysql"
        )

        banco_mongo.solicitacoes.create_index(
            "status"
        )

        banco_mongo.solicitacoes.create_index(
            [("data_criacao", -1)]
        )

        print("Índices criados com sucesso!")
        return True

    except PyMongoError as erro:
        print("Erro ao criar índices:", erro)
        return False
