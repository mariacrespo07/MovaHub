const form = document.getElementById('formLogin');
const campoEmail = document.getElementById('email');
const campoSenha = document.getElementById('senha');
const btnOlho = document.getElementById('btnOlho');
const btnEntrar = form.querySelector('.btn-entrar');

// Tela que abre depois do login, de acordo com o data-tipo do formulário
const destinos = {
  aacd: 'tela-aacd.html',
  fabricante: 'tela-fabricante.html'
};

// caixa de mensagem criada via JS
const caixaMsg = document.createElement('div');
caixaMsg.className = 'alert d-none';
caixaMsg.setAttribute('role', 'alert');
btnEntrar.before(caixaMsg);

btnOlho.addEventListener('click', () => {
  const mostrando = campoSenha.type === 'text';
  campoSenha.type = mostrando ? 'password' : 'text';
  btnOlho.querySelector('i').className = mostrando ? 'bi bi-eye' : 'bi bi-eye-slash';
});

function mostrarMensagem(msg, tipo) {
  caixaMsg.textContent = msg;
  caixaMsg.className = `alert alert-${tipo}`; // 'danger' ou 'success'
}

form.addEventListener('submit', (e) => {
  e.preventDefault();

  const emailOk = campoEmail.checkValidity();
  const senhaOk = campoSenha.checkValidity();
  campoEmail.classList.toggle('is-invalid', !emailOk);
  campoSenha.classList.toggle('is-invalid', !senhaOk);
  if (!emailOk || !senhaOk) return;

  // Sem back-end por enquanto: qualquer e-mail/senha válidos entram
  btnEntrar.disabled = true;
  btnEntrar.textContent = 'Redirecionando...';
  mostrarMensagem('Login efetuado com sucesso!', 'success');

  setTimeout(() => {
    window.location.href = destinos[form.dataset.tipo];
  }, 1000);
});
