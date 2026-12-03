
const form = document.getElementById("formLogin");
const campoEmail = document.getElementById("email");
const campoSenha = document.getElementById("senha");
const btnOlho = document.getElementById("btnOlho");
const iconeOlho = btnOlho.querySelector("i");
const btnEntrar = form.querySelector('button[type="submit"]');

// Mostrar / esconder senha
btnOlho.addEventListener("click", () => {
  const estaOculta = campoSenha.type === "password";

  campoSenha.type = estaOculta ? "text" : "password";

  iconeOlho.classList.toggle("bi-eye", !estaOculta);
  iconeOlho.classList.toggle("bi-eye-slash", estaOculta);
});

// Área para mensagens de erro
const mensagem = document.createElement("div");
mensagem.className = "alert alert-danger d-none mt-3";
mensagem.setAttribute("role", "alert");

form.insertBefore(mensagem, btnEntrar);

// Login
form.addEventListener("submit", async (evento) => {
  evento.preventDefault();

  mensagem.classList.add("d-none");
  mensagem.textContent = "";

  // Validação dos campos
  form.querySelectorAll(".campo").forEach((campo) => {
    campo.classList.toggle("is-invalid", !campo.checkValidity());
  });

  if (!form.checkValidity()) {
    return;
  }

  const email = campoEmail.value.trim().toLowerCase();
  const senha = campoSenha.value;
  const tipo = form.dataset.tipo;

  if (!tipo || !["aacd", "fabricante"].includes(tipo)) {
    mensagem.textContent = "Tipo de acesso inválido.";
    mensagem.classList.remove("d-none");
    return;
  }

  btnEntrar.disabled = true;
  btnEntrar.textContent = "Verificando...";

  try {
    const resposta = await fetch("/api/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      credentials: "same-origin",
      body: JSON.stringify({
        email: email,
        senha: senha,
        tipo: tipo
      })
    });

    const resultado = await resposta.json();

    if (!resposta.ok) {
      throw new Error(resultado.erro || "Não foi possível realizar o login.");
    }

    // Redireciona somente após autenticação bem-sucedida
    window.location.href = resultado.redirect;

  } catch (erro) {
    mensagem.textContent =
      erro.message === "Failed to fetch"
        ? "Não foi possível conectar ao servidor. Verifique se o backend está iniciado."
        : erro.message;

    mensagem.classList.remove("d-none");

  } finally {
    btnEntrar.disabled = false;
    btnEntrar.textContent = "Entrar na plataforma";
  }
});
