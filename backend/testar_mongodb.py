from mongodb import testar_conexao_mongo, criar_colecoes, criar_indices

if testar_conexao_mongo():
    if criar_colecoes():
        criar_indices()