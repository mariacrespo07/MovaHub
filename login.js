const form = document.getElementById("formLogin");
const campoSenha = document.getElementById("senha");
const btnOlho = document.getElementById("btnOlho");
const iconeOlho = btnOlho.querySelector("i");

// Mostrar / esconder senha
btnOlho.addEventListener("click", () => {
  const estaOculta = campoSenha.type === "password";
  campoSenha.type = estaOculta ? "text" : "password";
  iconeOlho.classList.toggle("bi-eye", !estaOculta);
  iconeOlho.classList.toggle("bi-eye-slash", estaOculta);
});

// Validação e redirecionamento
form.addEventListener("submit", (evento) => {
  evento.preventDefault();

  form.querySelectorAll(".campo").forEach((campo) => {
    campo.classList.toggle("is-invalid", !campo.checkValidity());
  });

  if (!form.checkValidity()) return;

  // Usa o data-destino do formulário, se existir.
  // Se não existir, decide pelo nome da página de login.
  const destino =
    form.dataset.destino ||
    (location.pathname.includes("fabricante")
      ? "tela-fabricante.html"
      : "tela-aacd.html");

  window.location.href = destino;
});