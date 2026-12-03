
def verificar_senha(senha: str, armazenado: str) -> bool:
    if not armazenado:
        return False

    return senha == armazenado
