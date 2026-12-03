// ==========================================
// CONFIGURAÇÃO DA API
// ==========================================

const API_URL = "/api/solicitacoes";

// ==========================================
// ESTADO DA TELA
// (começa vazio: só recebe dados reais da API)
// ==========================================

let requests = [];


// ==========================================
// ELEMENTOS HTML
// ==========================================

const requestsBody = document.getElementById("requestsBody");
const requestsTable = document.getElementById("requestsTable");

const emptyState = document.getElementById("emptyState");
const emptyTitle = document.getElementById("emptyTitle");
const emptyText = document.getElementById("emptyText");


// ==========================================
// TRADUÇÃO DOS ENUMS DO BACK-END
// ==========================================

const URGENCY_LABEL = {
    ALTA: "Alta",
    MEDIA: "Média",
    BAIXA: "Baixa"
};

const STATUS_LABEL = {
    ATIVA: "Ativa",
    EM_PRODUCAO: "Em produção",
    PRONTO: "Concluída",
    CONCLUIDA: "Concluída",
    CANCELADA: "Cancelada"
};

const STATUS_DESCRIPTION = {
    ATIVA: "Solicitação aguardando análise e associação a um fabricante.",
    EM_PRODUCAO: "Produção iniciada. O fabricante está preparando a prótese.",
    PRONTO: "O fabricante finalizou a produção. O pedido está pronto para retirada ou entrega.",
    CONCLUIDA: "Solicitação concluída e entregue ao paciente."
};

// ==========================================
// FORMATADORES
// ==========================================

function formatId(id) {

    return String(id).padStart(4, "0");

}


function formatDate(isoDate) {

    // isoDate chega como "2026-06-18"

    return new Date(`${isoDate}T12:00:00`)
        .toLocaleDateString("pt-BR", {
            day: "2-digit",
            month: "short"
        })
        .replace(".", "");

}


function formatDeadline(request) {

    if (request.status === "CONCLUIDA") {
        return "Entregue";
    }

    return request.prazo ? formatDate(request.prazo) : "—";

}


// ==========================================
// CLASSES DE STATUS
// ==========================================

function statusClass(status) {

    if (status === "ATIVA") {
        return "status-active";
    }

    if (status === "EM_PRODUCAO") {
        return "status-production";
    }

    if (status === "PRONTO" || status === "CONCLUIDA") {
        return "status-done";
    }

    if (status === "CANCELADA") {
        return "status-cancelled";
    }

    return "status-production";

}


// ==========================================
// CLASSES DE URGÊNCIA
// ==========================================

function urgencyClass(urgency) {

    if (urgency === "ALTA") {
        return "urgency-high";
    }

    if (urgency === "MEDIA") {
        return "urgency-medium";
    }

    return "urgency-low";

}


// ==========================================
// ESTADO VAZIO / ERRO
// ==========================================

function showMessage(title, text = "", isError = false) {

    emptyTitle.textContent = title;

    emptyText.textContent = text;

    emptyState.classList.toggle("is-error", isError);

    emptyState.classList.remove("d-none");

    requestsTable.classList.add("d-none");

}


function hideMessage() {

    emptyState.classList.add("d-none");

    requestsTable.classList.remove("d-none");

}


// ==========================================
// RENDERIZAR SOLICITAÇÕES
// ==========================================

function renderRequests() {

    requestsBody.innerHTML = "";


    // Atualizar números dos cards

    document.getElementById("activeCount").textContent =
        requests.filter(r => r.status === "ATIVA").length;

    document.getElementById("productionCount").textContent =
        requests.filter(r => r.status === "EM_PRODUCAO").length;

    document.getElementById("doneCount").textContent =
        requests.filter(r =>
            r.status === "CONCLUIDA" || r.status === "PRONTO"
        ).length;


    // Sem dados: mostra mensagem e não desenha a tabela

    if (requests.length === 0) {

        showMessage(
            "Nenhuma solicitação cadastrada.",
            "Clique em “Nova solicitação” para começar."
        );

        return;

    }


    hideMessage();


    requests.forEach(request => {

        const row = document.createElement("tr");
        console.log("Solicitação:", request.id, "| Status:", request.status);

        row.innerHTML = `
            <td class="request-id">#${formatId(request.id)}</td>

            <td class="patient"></td>

            <td></td>

            <td class="${urgencyClass(request.urgencia)}"></td>

            <td>
                <span class="status ${statusClass(request.status)}"></span>
            </td>

            <td></td>

            <td></td>

            <td>
                <a href="#" class="view-link" data-id="${request.id}">
                    Ver <i class="bi bi-chevron-right"></i>
                </a>

            ${request.status === "ATIVA" ? `
                <button
                    type="button"
                    class="btn btn-sm btn-outline-danger cancel-request ms-2"
                    data-id="${request.id}">
                    Cancelar
                </button>
            ` : ""}
            </td>
        `;


        // textContent evita que texto digitado vire HTML

        row.children[1].textContent = request.paciente;

        row.children[2].textContent = request.tipoProtese;

        row.children[3].textContent = URGENCY_LABEL[request.urgencia] ?? request.urgencia;

        row.children[4].querySelector(".status").textContent =
            STATUS_LABEL[request.status] ?? request.status;

        row.children[5].textContent = request.fabricante || "—";

        row.children[6].textContent = formatDeadline(request);

        requestsBody.appendChild(row);

            });

        }


let solicitacaoParaCancelar = null;

const modalCancelamento = new bootstrap.Modal(
    document.getElementById("cancelRequestModal")
);

const botaoConfirmarCancelamento = document.getElementById(
    "confirmCancelRequest"
);

// Abre a tela de confirmação
requestsBody.addEventListener("click", (event) => {
    const botao = event.target.closest(".cancel-request");

    if (!botao) return;

    solicitacaoParaCancelar = botao.dataset.id;
    modalCancelamento.show();
});

// Confirma o cancelamento
botaoConfirmarCancelamento.addEventListener("click", async () => {
    if (!solicitacaoParaCancelar) return;

    botaoConfirmarCancelamento.disabled = true;

    try {
        const response = await fetch(
            `${API_URL}/${solicitacaoParaCancelar}/cancelar`,
            { method: "PUT" }
        );

        const resultado = await response.json();

        if (!response.ok) {
            throw new Error(
                resultado.erro || "Não foi possível cancelar."
            );
        }

        modalCancelamento.hide();
        solicitacaoParaCancelar = null;

        await loadRequests();

    } catch (error) {
        console.error("Erro ao cancelar:", error);
        alert(error.message);

    } finally {
        botaoConfirmarCancelamento.disabled = false;
    }
});

// ==========================================
// CARREGAR SOLICITAÇÕES DA API
// ==========================================

async function loadRequests() {

    try {

        const response = await fetch(API_URL);

        if (!response.ok) {
            throw new Error(`Erro ${response.status}`);
        }

        requests = await response.json();

        renderRequests();

    } catch (error) {

        console.error("Falha ao carregar solicitações:", error);

        requests = [];

        document.getElementById("activeCount").textContent = 0;
        document.getElementById("productionCount").textContent = 0;
        document.getElementById("doneCount").textContent = 0;

        showMessage(
            "Não foi possível carregar as solicitações.",
            "Verifique se o servidor está rodando e tente novamente.",
            true
        );

    }

}


// ==========================================
// NOTIFICAÇÕES
// ==========================================

function showToast(message) {

    document.getElementById("toastMessage").textContent = message;

    bootstrap.Toast
        .getOrCreateInstance(document.getElementById("appToast"))
        .show();

}


// ==========================================
// VISUALIZAR DETALHES
// ==========================================

requestsBody.addEventListener("click", event => {

    const link = event.target.closest(".view-link");

    if (!link) return;

    event.preventDefault();


    const request = requests.find(item => String(item.id) === link.dataset.id);

    if (!request) return;


    document.getElementById("detailsTitle").textContent =
        `Solicitação #${formatId(request.id)}`;


    document.getElementById("detailsContent").innerHTML = `

        <dl class="row mb-0">

            <dt class="col-5 text-secondary fw-medium mb-2">
                Paciente
            </dt>

            <dd class="col-7 mb-2" id="detailPatient"></dd>


            <dt class="col-5 text-secondary fw-medium mb-2">
                Prótese
            </dt>

            <dd class="col-7 mb-2" id="detailType"></dd>


            <dt class="col-5 text-secondary fw-medium mb-2">
                Urgência
            </dt>

            <dd class="col-7 mb-2" id="detailUrgency"></dd>


            <dt class="col-5 text-secondary fw-medium mb-2">
                Status
            </dt>

            <dd class="col-7 mb-2" id="detailStatus"></dd>


            <dt class="col-5 text-secondary fw-medium mb-2">
                Fabricante
            </dt>

            <dd class="col-7 mb-2" id="detailManufacturer"></dd>


            <dt class="col-5 text-secondary fw-medium mb-2">
                Prazo
            </dt>

            <dd class="col-7 mb-2" id="detailDeadline"></dd>

        </dl>

        <hr>

        <p class="text-secondary mb-0" id="detailDescription"></p>

        <div class="detail-images mt-3" id="detailImages"></div>

    `;


    document.getElementById("detailPatient").textContent = request.paciente;

    document.getElementById("detailType").textContent = request.tipoProtese;

    document.getElementById("detailUrgency").textContent =
        URGENCY_LABEL[request.urgencia] ?? request.urgencia;

    document.getElementById("detailStatus").textContent =
        STATUS_LABEL[request.status] ?? request.status;

    document.getElementById("detailManufacturer").textContent =
        request.fabricante || "—";

    document.getElementById("detailDeadline").textContent =
        formatDeadline(request);

    document.getElementById("detailDescription").textContent =
        STATUS_DESCRIPTION[request.status] ?? "";


    // Imagens da prótese (clique para abrir em tamanho real)

    const detailImages = document.getElementById("detailImages");

    (request.imagens || []).forEach(fileName => {

        const url = `${IMAGES_API}/${encodeURIComponent(fileName)}`;

        const link = document.createElement("a");

        link.href = url;

        link.target = "_blank";

        link.rel = "noopener";


        const img = document.createElement("img");

        img.src = url;

        img.alt = "Imagem da prótese";

        img.width = 96;

        img.height = 96;

        img.loading = "lazy";


        link.appendChild(img);

        detailImages.appendChild(link);

    });


    bootstrap.Modal
        .getOrCreateInstance(document.getElementById("detailsModal"))
        .show();

});


// ==========================================
// IMAGENS DA PRÓTESE (SELEÇÃO E PRÉ-VISUALIZAÇÃO)
// ==========================================

const MAX_IMAGES = 5;

const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5 MB

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const IMAGES_API = "/api/imagens";

let selectedImages = [];


const imageInput = document.getElementById("prosthesisImages");

const imagePreviews = document.getElementById("imagePreviews");

const imageError = document.getElementById("imageError");


function showImageError(message) {

    imageError.textContent = message;

    imageError.classList.toggle("d-none", !message);

}


function renderImagePreviews() {

    imagePreviews.innerHTML = "";


    selectedImages.forEach((file, index) => {

        const box = document.createElement("div");

        box.className = "image-preview";


        const img = document.createElement("img");

        img.src = URL.createObjectURL(file);

        img.alt = file.name;

        img.width = 76;

        img.height = 76;

        img.onload = () => URL.revokeObjectURL(img.src);


        const removeButton = document.createElement("button");

        removeButton.type = "button";

        removeButton.textContent = "×";

        removeButton.setAttribute("aria-label", "Remover imagem");

        removeButton.dataset.index = index;


        box.appendChild(img);

        box.appendChild(removeButton);

        imagePreviews.appendChild(box);

    });

}


function clearSelectedImages() {

    selectedImages = [];

    imageInput.value = "";

    showImageError("");

    renderImagePreviews();

}


imageInput.addEventListener("change", () => {

    let error = "";


    Array.from(imageInput.files).forEach(file => {

        if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {

            error = `"${file.name}" não é um formato aceito (use JPG, PNG ou WebP).`;

            return;

        }

        if (file.size > MAX_IMAGE_SIZE) {

            error = `"${file.name}" passa de 5 MB.`;

            return;

        }

        if (selectedImages.length >= MAX_IMAGES) {

            error = `Você pode enviar no máximo ${MAX_IMAGES} imagens.`;

            return;

        }

        selectedImages.push(file);

    });


    // Limpa o input para permitir escolher o mesmo arquivo de novo

    imageInput.value = "";

    showImageError(error);

    renderImagePreviews();

});


imagePreviews.addEventListener("click", event => {

    const button = event.target.closest("button[data-index]");

    if (!button) return;


    selectedImages.splice(Number(button.dataset.index), 1);

    showImageError("");

    renderImagePreviews();

});


// Ao fechar o modal (Cancelar, X ou fora dele), limpa tudo

document.getElementById("newRequestModal").addEventListener("hidden.bs.modal", () => {

    document.getElementById("newRequestForm").reset();

    clearSelectedImages();

});


// ==========================================
// CADASTRAR NOVA SOLICITAÇÃO
// ==========================================

document.getElementById("newRequestForm").addEventListener("submit", async event => {

    event.preventDefault();


    const form = event.target;

    const submitButton = document.getElementById("submitButton");


    const dateValue = document.getElementById("deadline").value;


    const hoursValue = document.getElementById("printHours").value;

    const gramsValue = document.getElementById("filamentGrams").value;


    const payload = {

        paciente: document.getElementById("patientName").value.trim(),

        tipoProtese: document.getElementById("prosthesisType").value,

        urgencia: document.getElementById("urgency").value,

        prazo: dateValue || null,

        material: document.getElementById("material").value,

        tipoFilamento: document.getElementById("filamentType").value.trim() || null,

        tempoEstimadoMin: hoursValue ? Math.round(Number(hoursValue) * 60) : null,

        filamentoGramas: gramsValue ? Number(gramsValue) : null

    };


    submitButton.disabled = true;


    try {

        // Os dados vão como JSON e as imagens como arquivos.
        // Não definimos Content-Type: o navegador cria o boundary sozinho.

        const formData = new FormData();

        formData.append(
            "dados",
            new Blob([JSON.stringify(payload)], { type: "application/json" })
        );

        selectedImages.forEach(file => formData.append("imagens", file));


        const response = await fetch(API_URL, {

            method: "POST",

            body: formData

        });


        if (!response.ok) {
            throw new Error(`Erro ${response.status}`);
        }


        // Recarrega a lista a partir do banco

        await loadRequests();


        form.reset();

        clearSelectedImages();


        bootstrap.Modal
            .getOrCreateInstance(document.getElementById("newRequestModal"))
            .hide();


        showToast("Solicitação criada com sucesso!");

    } catch (error) {

        console.error("Falha ao criar solicitação:", error);

        showToast("Não foi possível criar a solicitação. Tente novamente.");

    } finally {

        submitButton.disabled = false;

    }

});


// ==========================================
// NOVOS FABRICANTES
// (cada informação só aparece se o dado existir)
// ==========================================

const MANUFACTURERS_API = "/api/fabricantes";

let newManufacturers = [];


function updateNewManufacturersCounters(total) {

    const badge = document.getElementById("newManufacturersBadge");

    const pill = document.getElementById("pendingPill");


    badge.textContent = total;

    badge.classList.toggle("d-none", total === 0);


    pill.textContent = `${total} ${total === 1 ? "cadastro pendente" : "cadastros pendentes"}`;

    pill.classList.toggle("d-none", total === 0);

}


function showNewManufacturersMessage(title, text = "", isError = false) {

    document.getElementById("newManufacturersGrid").innerHTML = "";

    document.getElementById("newManufacturersTitle").textContent = title;

    document.getElementById("newManufacturersText").textContent = text;

    const box = document.getElementById("newManufacturersEmpty");

    box.classList.toggle("is-error", isError);

    box.classList.remove("d-none");

}


function createDetail(label, value) {

    const row = el("div", "maker-detail");

    row.appendChild(el("span", "maker-detail-label", label));

    row.appendChild(el("span", "maker-detail-value", value));

    return row;

}


function createNewManufacturerCard(m) {

    const col = el("div", "col-12 col-md-6 col-xl-4");

    const card = el("div", "maker-card");


    // Topo: ícone e selo de status

    const top = el("div", "maker-top");

    const icon = el("div", "maker-icon");

    icon.appendChild(el("i", "bi bi-building"));

    top.appendChild(icon);

    top.appendChild(el("span", "maker-badge is-pending", "Aguardando análise"));

    card.appendChild(top);


    // Nome, tipo · local e descrição

    const info = el("div");

    info.appendChild(el("h3", "maker-name", m.nome));


    const place = [m.cidade, m.uf].filter(Boolean).join(", ");

    const subtitle = [m.tipo, place].filter(Boolean).join(" · ");

    if (subtitle) info.appendChild(el("p", "maker-sub", subtitle));

    if (m.descricao) info.appendChild(el("p", "maker-desc", m.descricao));

    card.appendChild(info);


    // Responsável, e-mail e estrutura (só o que existir)

    const details = el("div", "maker-details");

    if (m.responsavel) details.appendChild(createDetail("Responsável", m.responsavel));

    if (m.email) details.appendChild(createDetail("E-mail de contato", m.email));

    if (Number.isFinite(m.impressorasTotal) && m.impressorasTotal > 0) {

        let structure = `${m.impressorasTotal} ${m.impressorasTotal === 1 ? "impressora" : "impressoras"}`;

        if (Number.isFinite(m.impressorasLivres)) {

            structure += ` · ${m.impressorasLivres} ${m.impressorasLivres === 1 ? "disponível" : "disponíveis"}`;

        }

        details.appendChild(createDetail("Estrutura informada", structure));

    }

    if (details.children.length > 0) card.appendChild(details);


    // Materiais

    if (Array.isArray(m.materiais) && m.materiais.length > 0) {

        const tags = el("div", "maker-tags");

        m.materiais.forEach(material => tags.appendChild(el("span", "maker-tag", material)));

        card.appendChild(tags);

    }


    // Ações

    const actions = el("div", "maker-actions");

    const accept = el("button", "btn-accept", "Aceitar fabricante");

    accept.type = "button";

    accept.dataset.action = "aprovar";

    accept.dataset.id = m.id;

    const decline = el("button", "btn-decline", "Recusar");

    decline.type = "button";

    decline.dataset.action = "recusar";

    decline.dataset.id = m.id;

    actions.appendChild(accept);

    actions.appendChild(decline);

    card.appendChild(actions);


    col.appendChild(card);

    return col;

}


function renderNewManufacturers() {

    updateNewManufacturersCounters(newManufacturers.length);


    if (newManufacturers.length === 0) {

        showNewManufacturersMessage(
            "Nenhum novo fabricante no momento.",
            "Quando um fabricante se cadastrar, ele aparecerá aqui para aprovação."
        );

        return;

    }


    document.getElementById("newManufacturersEmpty").classList.add("d-none");

    const grid = document.getElementById("newManufacturersGrid");

    grid.innerHTML = "";

    newManufacturers.forEach(m => grid.appendChild(createNewManufacturerCard(m)));

}


async function loadNewManufacturers() {
    try {
        const response = await fetch(`${MANUFACTURERS_API}/novos`);

        if (!response.ok) {
            throw new Error(`Erro ${response.status}`);
        }

        const dados = await response.json();

        newManufacturers = (dados.fabricantes || []).map(f => {
            const partes = (f.cidade_uf || "").split(" - ");

            return {
                id: f.id_fabricante,
                nome: f.razao_social,
                tipo: f.tipo_fabricante,
                cidade: partes.slice(0, -1).join(" - "),
                uf: partes.length > 1 ? partes[partes.length - 1] : "",
                email: f.email_fabricante
            };
        });

        renderNewManufacturers();

    } catch (error) {
        console.error("Falha ao carregar novos fabricantes:", error);

        newManufacturers = [];

        updateNewManufacturersCounters(0);

        showNewManufacturersMessage(
            "Não foi possível carregar os novos fabricantes.",
            "Verifique se o servidor está rodando e tente novamente.",
            true
        );
    }
}


// Aceitar / Recusar

document.getElementById("newManufacturersGrid").addEventListener("click", async event => {

    const button = event.target.closest("button[data-action]");

    if (!button) return;


    const action = button.dataset.action;

    const id = button.dataset.id;


    // Trava os dois botões do card enquanto a requisição roda

    const buttons = button.parentElement.querySelectorAll("button");

    buttons.forEach(b => b.disabled = true);


    try {

        const response = await fetch(`${MANUFACTURERS_API}/${id}/${action}`, {
            method: "PUT"
        });

        if (!response.ok) {
            throw new Error(`Erro ${response.status}`);
        }

        await loadNewManufacturers();

        showToast(
            action === "aprovar"
                ? "Fabricante aceito!"
                : "Fabricante recusado."
        );

    } catch (error) {

        console.error("Falha ao atualizar fabricante:", error);

        buttons.forEach(b => b.disabled = false);

        showToast("Não foi possível concluir a ação. Tente novamente.");

    }

});


// ==========================================
// FABRICANTES DISPONÍVEIS
// (cada informação só aparece se o dado existir)
// ==========================================

let manufacturers = [];


function el(tag, className, text) {

    const node = document.createElement(tag);

    if (className) node.className = className;

    if (text !== undefined && text !== null) node.textContent = text;

    return node;

}


function showManufacturersMessage(title, text = "", isError = false) {

    document.getElementById("manufacturersGrid").innerHTML = "";

    document.getElementById("manufacturersCount").textContent = "";

    document.getElementById("manufacturersTitle").textContent = title;

    document.getElementById("manufacturersText").textContent = text;

    const box = document.getElementById("manufacturersEmpty");

    box.classList.toggle("is-error", isError);

    box.classList.remove("d-none");

}


function createManufacturerCard(m) {

    const col = el("div", "col-12 col-md-6 col-xl-4");

    const card = el("div", "maker-card");


    // Topo: nome, tipo · local e selo de disponibilidade

    const top = el("div", "maker-top");

    const info = el("div");

    info.appendChild(el("h3", "maker-name", m.nome));


    const place = [m.cidade, m.uf].filter(Boolean).join(", ");

    const subtitle = [m.tipo, place].filter(Boolean).join(" · ");

    if (subtitle) info.appendChild(el("p", "maker-sub", subtitle));

    top.appendChild(info);


    if (typeof m.disponivel === "boolean") {

        top.appendChild(el(
            "span",
            "maker-badge " + (m.disponivel ? "is-available" : "is-busy"),
            m.disponivel ? "Disponível" : "Indisponível"
        ));

    }

    card.appendChild(top);


    // Impressoras e capacidade (só se houver os números)

    if (Number.isFinite(m.impressorasTotal) && m.impressorasTotal > 0
        && Number.isFinite(m.impressorasLivres)) {

        const printers = el("div", "maker-printers");

        printers.appendChild(el("i", "bi bi-printer"));

        printers.appendChild(el(
            "span", "",
            `${m.impressorasLivres}/${m.impressorasTotal} impressoras livres`
        ));

        card.appendChild(printers);


        const percent = Math.round((m.impressorasLivres / m.impressorasTotal) * 100);

        const capacity = el("div");

        const head = el("div", "maker-capacity-head");

        head.appendChild(el("span", "", "Capacidade livre"));

        head.appendChild(el("span", "", `${percent}%`));

        const bar = el("div", "maker-bar");

        const fill = el("div", "maker-bar-fill");

        fill.style.width = `${percent}%`;

        bar.appendChild(fill);

        capacity.appendChild(head);

        capacity.appendChild(bar);

        card.appendChild(capacity);

    }


    // Materiais

    if (Array.isArray(m.materiais) && m.materiais.length > 0) {

        const tags = el("div", "maker-tags");

        m.materiais.forEach(material => tags.appendChild(el("span", "maker-tag", material)));

        card.appendChild(tags);

    }


    // Rodapé: avaliação (se existir) e botão

    const footer = el("div", "maker-footer");

    if (Number.isFinite(m.avaliacao)) {

        const rating = el("span", "maker-rating");

        rating.appendChild(el("i", "bi bi-star-fill"));

        rating.appendChild(document.createTextNode(m.avaliacao.toFixed(1)));

        footer.appendChild(rating);

    }

    const button = el("button", "btn-match", "Solicitar match");

    button.type = "button";

    button.dataset.id = m.id;

    button.disabled = m.disponivel === false;

    footer.appendChild(button);

    card.appendChild(footer);


    col.appendChild(card);

    return col;

}


function renderManufacturers() {

    if (manufacturers.length === 0) {

        showManufacturersMessage(
            "Nenhum fabricante cadastrado.",
            "Os fabricantes aprovados aparecerão aqui."
        );

        return;

    }


    document.getElementById("manufacturersEmpty").classList.add("d-none");

    const total = manufacturers.length;

    document.getElementById("manufacturersCount").textContent =
        `${total} ${total === 1 ? "parceiro cadastrado" : "parceiros cadastrados"}`;


    const grid = document.getElementById("manufacturersGrid");

    grid.innerHTML = "";

    manufacturers.forEach(m => grid.appendChild(createManufacturerCard(m)));

}


async function loadManufacturers() {

    try {

        const response = await fetch(MANUFACTURERS_API);

        if (!response.ok) {
            throw new Error(`Erro ${response.status}`);
        }

        manufacturers = await response.json();

        renderManufacturers();

    } catch (error) {

        console.error("Falha ao carregar fabricantes:", error);

        manufacturers = [];

        showManufacturersMessage(
            "Não foi possível carregar os fabricantes.",
            "Verifique se o servidor está rodando e tente novamente.",
            true
        );

    }

}


// ------------------------------------------
// SOLICITAR MATCH
// ------------------------------------------

let matchManufacturerId = null;


document.getElementById("manufacturersGrid").addEventListener("click", event => {

    const button = event.target.closest(".btn-match");

    if (!button) return;


    const manufacturer = manufacturers.find(m => String(m.id) === button.dataset.id);

    if (!manufacturer) return;


    matchManufacturerId = manufacturer.id;

    document.getElementById("matchTitle").textContent =
        `Solicitar match com ${manufacturer.nome}`;


    // Só solicitações ativas que ainda não têm fabricante

    const candidates = requests.filter(r => r.status === "ATIVA" && !r.fabricante);

    const select = document.getElementById("matchRequestSelect");

    select.innerHTML = "";

    candidates.forEach(r => {

        const option = document.createElement("option");

        option.value = r.id;

        option.textContent = `#${formatId(r.id)} · ${r.paciente} · ${r.tipoProtese}`;

        select.appendChild(option);

    });


    const hasCandidates = candidates.length > 0;

    document.getElementById("matchFields").classList.toggle("d-none", !hasCandidates);

    document.getElementById("matchEmpty").classList.toggle("d-none", hasCandidates);

    document.getElementById("matchSubmit").disabled = !hasCandidates;


    bootstrap.Modal
        .getOrCreateInstance(document.getElementById("matchModal"))
        .show();

});



document.getElementById("matchForm").addEventListener("submit", async event => {

    event.preventDefault();

    const submitButton = document.getElementById("matchSubmit");
    const solicitacaoId = document.getElementById("matchRequestSelect").value;

    if (!solicitacaoId || !matchManufacturerId) return;

    submitButton.disabled = true;

    try {

        const response = await fetch(`/api/solicitacoes/${solicitacaoId}/match`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                id_fabricante: matchManufacturerId
            })
        });

        if (!response.ok) {
            const erro = await response.json();
            throw new Error(erro.erro || `Erro ${response.status}`);
        }

        await loadRequests();

        bootstrap.Modal
            .getOrCreateInstance(document.getElementById("matchModal"))
            .hide();

        showToast("Match solicitado com sucesso!");

    } catch (error) {

        console.error("Falha ao solicitar match:", error);

        showToast(error.message || "Não foi possível solicitar o match. Tente novamente.");

    } finally {

        submitButton.disabled = false;

    }

});



// ==========================================
// TROCA DE SEÇÕES
// ==========================================

const SECTIONS = {

    "solicitacoes": ["statsRow", "solicitacoes"],

    "fabricantes": ["statsRow", "fabricantesSection"],

    "novos-fabricantes": ["statsRow", "novosFabricantesSection"]

};


function showSection(name) {

    Object.values(SECTIONS).flat().forEach(id => {

        document.getElementById(id).classList.add("d-none");

    });


    (SECTIONS[name] || []).forEach(id => {

        document.getElementById(id).classList.remove("d-none");

    });


    if (name === "fabricantes") {

        loadManufacturers();

    }


    if (name === "novos-fabricantes") {

        loadNewManufacturers();

    }

}


// ==========================================
// NAVEGAÇÃO
// ==========================================

document.querySelectorAll(".nav-link").forEach(link => {

    link.addEventListener("click", event => {

        event.preventDefault();


        document.querySelectorAll(".nav-link").forEach(item => {

            item.classList.remove("active");

        });


        link.classList.add("active");


        showSection(link.dataset.section);

    });

});


// BOTÃO SAIR

document.getElementById("logoutButton").addEventListener("click", event => {

    event.preventDefault();

    window.location.href = "index.html";

});


// ==========================================
// INICIALIZAR A PÁGINA
// ==========================================

loadRequests();

loadNewManufacturers();

// Atualiza as solicitações automaticamente a cada 10 segundos
setInterval(() => {
    loadRequests();
}, 10000);