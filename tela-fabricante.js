// ==========================================
// CONFIGURAÇÃO
// ==========================================

// MODO DEMONSTRAÇÃO
//   true  = mostra dados FICTÍCIOS (arquivo demo-fabricante.js), só para ver
//           como a tela fica. Nada é salvo: ao recarregar, volta ao começo.
//   false = usa a API de verdade (Spring Boot).
const MODO_DEMONSTRACAO = false;

const API_FABRICANTES = "http://localhost:8080/api/fabricantes";

const IMAGES_API = "/api/imagens";


// ==========================================
// QUEM É O FABRICANTE (modo API)
// Por enquanto o id vem na própria URL:
//   tela-fabricante.html?id=1
// (quando existir login real, ele vira a sessão do usuário)
// ==========================================

const urlParams = new URLSearchParams(window.location.search);

const manufacturerId = /^\d+$/.test(urlParams.get("id") ?? "")
    ? urlParams.get("id")
    : null;


// ==========================================
// FONTE DOS DADOS
// A tela só conversa com "fonte": ela pode ser a API de verdade
// ou os dados fictícios do demo-fabricante.js
// ==========================================

class ErroApi extends Error {

    constructor(status) {

        super(`Erro ${status}`);

        this.status = status;

    }

}


function criarFonteApi() {

    const base = `${API_FABRICANTES}/${manufacturerId}`;


    async function pedir(caminho, opcoes) {

        const response = await fetch(`${base}${caminho}`, opcoes);

        if (!response.ok) {
            throw new ErroApi(response.status);
        }

        return response.status === 204 ? null : response.json();

    }


    return {

        carregarPainel: async () => {

            const response = await fetch("/api/fabricante/painel");

            if (!response.ok) {
                throw new ErroApi(response.status);
            }

            return response.json();

            },

        aceitar: async (id, idImpressora) => {

            const response = await fetch(`/api/solicitacoes/${id}/aceitar`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    id_impressora: idImpressora
                })
            });

            if (!response.ok) {
                throw new ErroApi(response.status);
            }

            return response.json();

        },

        pronto: async id => {

            const response = await fetch(`/api/solicitacoes/${id}/pronto`, {
                method: "PUT"
            });

            if (!response.ok) {
                throw new ErroApi(response.status);
            }

            return response.json();

        },

        recusar: id => pedir(`/pedidos/${id}/recusar`, { method: "PUT" }),

        criarImpressora: async dados => {

            const response = await fetch("/api/fabricante/impressoras", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(dados)
            });

            if (!response.ok) {
                throw new ErroApi(response.status);
            }

            return response.json();

        }

    };

}


function escolherFonte() {

    if (MODO_DEMONSTRACAO) {

        if (typeof criarFonteDemo !== "function") {

            console.error("demo-fabricante.js não foi carregado.");

            return null;

        }

        return criarFonteDemo();

    }

    return criarFonteApi();

}


const fonte = escolherFonte();


// ==========================================
// ESTADO DA TELA
// (começa vazio: só recebe dados da fonte)
// ==========================================

let orders = [];       // fila de pedidos

let production = [];   // pedidos aceitos, em produção

let printers = [];     // impressoras do fabricante

let filterUrgency = "TODAS";

let filterMaterial = "TODOS";


// ==========================================
// TRADUÇÕES
// ==========================================

const URGENCY_LABEL = {
    ALTA: "Alta",
    MEDIA: "Média",
    BAIXA: "Baixa"
};

const URGENCY_CLASS = {
    ALTA: "is-high",
    MEDIA: "is-medium",
    BAIXA: "is-low"
};

const URGENCY_RANK = {
    ALTA: 0,
    MEDIA: 1,
    BAIXA: 2
};

const PRINTER_STATUS = {
    LIVRE: ["Livre", "is-free"],
    OCUPADA: ["Ocupada", "is-busy"],
    MANUTENCAO: ["Manutenção", "is-maintenance"]
};

const MATERIAL_ORDER = ["PLA", "PETG", "TPU", "ABS", "Nylon"];


// ==========================================
// AUXILIARES
// ==========================================

function el(tag, className, text) {

    const node = document.createElement(tag);

    if (className) node.className = className;

    if (text !== undefined && text !== null) node.textContent = text;

    return node;

}


function setText(id, text) {

    document.getElementById(id).textContent = text;

}


function formatId(id) {

    return String(id).padStart(4, "0");

}


function formatDate(isoDate) {

    // isoDate chega como "2027-06-15"

    return new Date(`${isoDate}T12:00:00`)
        .toLocaleDateString("pt-BR", {
            day: "2-digit",
            month: "short"
        })
        .replace(".", "");

}


function formatDuration(totalMinutes) {

    const hours = Math.floor(totalMinutes / 60);

    const minutes = totalMinutes % 60;

    if (hours === 0) return `${minutes}min`;

    return `${hours}h ${String(minutes).padStart(2, "0")}min`;

}


// Soma um campo da lista. Devolve null se algum item não tem o valor
// (assim nunca mostramos um total "chutado").

function sumKnown(list, field) {

    let total = 0;

    for (const item of list) {

        if (!Number.isFinite(item[field])) return null;

        total += item[field];

    }

    return total;

}


function showToast(message) {

    setText("toastMessage", message);

    bootstrap.Toast
        .getOrCreateInstance(document.getElementById("appToast"))
        .show();

}


function urgencyBadge(urgency) {

    const badge = el("span", `urgency-badge ${URGENCY_CLASS[urgency]}`);

    badge.appendChild(el("span", "dot"));

    badge.appendChild(document.createTextNode(URGENCY_LABEL[urgency]));

    return badge;

}


// ==========================================
// MENSAGENS (vazio / erro) de cada aba
// prefix: "orders", "production" ou "printers"
// ==========================================

function showSectionMessage(prefix, title, text = "", isError = false) {

    setText(`${prefix}Title`, title);

    setText(`${prefix}Text`, text);

    const box = document.getElementById(`${prefix}Empty`);

    box.classList.toggle("is-error", isError);

    box.classList.remove("d-none");

}


function hideSectionMessage(prefix) {

    document.getElementById(`${prefix}Empty`).classList.add("d-none");

}


function showLoadError(title, text) {

    orders = [];

    production = [];

    printers = [];


    renderStats();

    document.getElementById("filtersBar").classList.add("d-none");

    document.getElementById("ordersGrid").innerHTML = "";

    document.getElementById("productionList").innerHTML = "";

    document.getElementById("printersGrid").innerHTML = "";

    document.getElementById("resourceSummary").classList.add("d-none");

    setText("queueCount", "");

    setText("productionTabCount", "");

    setText("printersSubtitle", "");


    showSectionMessage("orders", title, text, true);

    showSectionMessage("production", title, text, true);

    showSectionMessage("printers", title, text, true);

}


// ==========================================
// CARDS DE RESUMO E CONTADORES DAS ABAS
// ==========================================

function renderStats() {

    const totalPrinters = printers.length;

    const freePrinters = printers.filter(p => p.status === "LIVRE").length;


    setText("availableCount", orders.length);

    setText("productionCount", production.length);

    setText("printersFree", totalPrinters > 0 ? `${freePrinters}/${totalPrinters}` : "—");


    const filament = sumKnown(production, "filamentoGramas");

    setText("filamentCommitted", filament === null ? "—" : `${filament}g`);


    setText("queueCount", ` (${orders.length})`);

    setText("productionTabCount", ` (${production.length})`);

}


// ==========================================
// FILTROS (urgência e material)
// Os materiais vêm das impressoras e dos pedidos que existem
// ==========================================

function availableMaterials() {

    const materials = new Set();

    printers.forEach(p => (p.materiais ?? []).forEach(m => materials.add(m)));

    orders.forEach(o => { if (o.material) materials.add(o.material); });


    const position = m => {

        const index = MATERIAL_ORDER.indexOf(m);

        return index === -1 ? 99 : index;

    };


    return [...materials].sort((a, b) => position(a) - position(b) || a.localeCompare(b));

}


function createFilterChip(kind, value, label, isActive) {

    const chip = el("button", "chip-filter" + (isActive ? " is-active" : ""), label);

    chip.type = "button";

    chip.dataset.kind = kind;

    chip.dataset.value = value;

    return chip;

}


function renderFilters() {

    const bar = document.getElementById("filtersBar");

    bar.innerHTML = "";


    if (orders.length === 0) {

        bar.classList.add("d-none");

        return;

    }

    bar.classList.remove("d-none");


    const label = el("span", "filters-label");

    label.appendChild(el("i", "bi bi-filter-left"));

    label.appendChild(el("span", "", "Filtrar:"));

    bar.appendChild(label);


    [
        ["TODAS", "Todas urgências"],
        ["ALTA", "Alta"],
        ["MEDIA", "Média"],
        ["BAIXA", "Baixa"]
    ].forEach(([value, text]) => {

        bar.appendChild(createFilterChip("urgency", value, text, filterUrgency === value));

    });


    const materials = availableMaterials();

    if (!materials.includes(filterMaterial)) filterMaterial = "TODOS";


    if (materials.length > 0) {

        bar.appendChild(el("span", "filters-divider"));

        bar.appendChild(createFilterChip("material", "TODOS", "Todos materiais", filterMaterial === "TODOS"));

        materials.forEach(material => {

            bar.appendChild(createFilterChip("material", material, material, filterMaterial === material));

        });

    }

}


document.getElementById("filtersBar").addEventListener("click", event => {

    const chip = event.target.closest(".chip-filter");

    if (!chip) return;


    if (chip.dataset.kind === "urgency") {
        filterUrgency = chip.dataset.value;
    } else {
        filterMaterial = chip.dataset.value;
    }


    renderFilters();

    renderOrders();

});


// ==========================================
// ABA: FILA DE PEDIDOS
// (cada informação só aparece se o dado existir)
// ==========================================

function createRing(percent) {

    const radius = 27;

    const circumference = 2 * Math.PI * radius;

    const value = Math.max(0, Math.min(100, Math.round(percent)));


    const wrapper = el(
        "div",
        "order-ring " + (value >= 90 ? "is-good" : value >= 70 ? "is-ok" : "is-low")
    );


    const ns = "http://www.w3.org/2000/svg";

    const svg = document.createElementNS(ns, "svg");

    svg.setAttribute("viewBox", "0 0 64 64");


    const track = document.createElementNS(ns, "circle");

    track.setAttribute("class", "ring-track");

    track.setAttribute("cx", "32");

    track.setAttribute("cy", "32");

    track.setAttribute("r", String(radius));


    const arc = document.createElementNS(ns, "circle");

    arc.setAttribute("class", "ring-value");

    arc.setAttribute("cx", "32");

    arc.setAttribute("cy", "32");

    arc.setAttribute("r", String(radius));

    arc.setAttribute("stroke-dasharray", String(circumference));

    arc.setAttribute("stroke-dashoffset", String(circumference * (1 - value / 100)));


    svg.appendChild(track);

    svg.appendChild(arc);

    wrapper.appendChild(svg);

    wrapper.appendChild(el("span", "", `${value}%`));

    return wrapper;

}


function createTile(iconClass, label, value) {

    const tile = el("div", "order-tile");

    const labelRow = el("div", "order-tile-label");

    labelRow.appendChild(el("i", `bi ${iconClass}`));

    labelRow.appendChild(el("span", "", label));

    tile.appendChild(labelRow);

    tile.appendChild(el("div", "order-tile-value", value));

    return tile;

}


function createOrderCard(o) {

    const col = el("div", "col-12 col-md-6 col-xl-4");

    const card = el("div", "order-card " + (URGENCY_CLASS[o.urgencia] ?? ""));


    // Topo: anel (se houver), título, urgência, paciente, id e prazo

    const head = el("div", "order-head");


    if (Number.isFinite(o.compatibilidade)) {

        head.appendChild(createRing(o.compatibilidade));

    }


    const main = el("div", "order-main");

    const titleRow = el("div", "order-title-row");

    titleRow.appendChild(el("h3", "order-title", o.tipoProtese));

    if (URGENCY_LABEL[o.urgencia]) titleRow.appendChild(urgencyBadge(o.urgencia));

    main.appendChild(titleRow);


    main.appendChild(el("p", "order-sub", [o.paciente, o.unidade].filter(Boolean).join(" · ")));

    main.appendChild(el("p", "order-id", `#${formatId(o.id)}`));

    head.appendChild(main);


    if (o.prazo) {

        const deadline = el("div", "order-deadline");

        deadline.appendChild(el("div", "order-deadline-label", "Prazo"));

        deadline.appendChild(el("div", "order-deadline-value", formatDate(o.prazo)));

        head.appendChild(deadline);

    }

    card.appendChild(head);


    // Tempo, filamento e material (só os que existirem)

    const tiles = el("div", "order-tiles");

    if (Number.isFinite(o.tempoEstimadoMin) && o.tempoEstimadoMin > 0) {
        tiles.appendChild(createTile("bi-clock", "Tempo", formatDuration(o.tempoEstimadoMin)));
    }

    if (Number.isFinite(o.filamentoGramas) && o.filamentoGramas > 0) {
        tiles.appendChild(createTile("bi-bullseye", "Filamento", `${o.filamentoGramas}g`));
    }

    if (o.material) {
        tiles.appendChild(createTile("bi-box", "Material", o.material));
    }

    if (tiles.children.length > 0) card.appendChild(tiles);


    // Tipo de filamento

    if (o.tipoFilamento) {

        const row = el("div", "order-filament-row", "Tipo de filamento:");

        row.appendChild(el("strong", "", o.tipoFilamento));

        card.appendChild(row);

    }


    // Imagens enviadas pela AACD

    if (Array.isArray(o.imagens) && o.imagens.length > 0) {

        const images = el("div", "order-images");

        o.imagens.forEach(fileName => {

            const url = `${IMAGES_API}/${encodeURIComponent(fileName)}`;

            const link = el("a");

            link.href = url;

            link.target = "_blank";

            link.rel = "noopener";


            const img = el("img");

            img.src = url;

            img.alt = "Imagem da prótese";

            img.width = 56;

            img.height = 56;

            img.loading = "lazy";


            link.appendChild(img);

            images.appendChild(link);

        });

        card.appendChild(images);

    }


    // Ações

    const actions = el("div", "order-actions");


    const refuse = el("button", "btn-refuse");

    refuse.type = "button";

    refuse.dataset.action = "recusar";

    refuse.dataset.id = o.id;

    refuse.appendChild(el("i", "bi bi-x-lg"));

    refuse.appendChild(document.createTextNode("Recusar"));


    const accept = el("button", "btn-accept-order");

    accept.type = "button";

    accept.dataset.action = "aceitar";

    accept.dataset.id = o.id;

    accept.appendChild(el("i", "bi bi-check-lg"));

    accept.appendChild(document.createTextNode("Aceitar produção"));


    actions.appendChild(refuse);

    actions.appendChild(accept);

    card.appendChild(actions);


    col.appendChild(card);

    return col;

}


function renderOrders() {

    const grid = document.getElementById("ordersGrid");

    grid.innerHTML = "";


    if (orders.length === 0) {

        showSectionMessage(
            "orders",
            "Nenhum pedido disponível no momento.",
            "Quando a AACD criar uma solicitação compatível com a sua estrutura, ela aparecerá aqui."
        );

        return;

    }


    const visible = orders
        .filter(o => filterUrgency === "TODAS" || o.urgencia === filterUrgency)
        .filter(o => filterMaterial === "TODOS" || o.material === filterMaterial)
        .sort((a, b) =>
            (URGENCY_RANK[a.urgencia] ?? 9) - (URGENCY_RANK[b.urgencia] ?? 9)
            || (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999")
            || a.id - b.id
        );


    if (visible.length === 0) {

        showSectionMessage(
            "orders",
            "Nenhum pedido com esses filtros.",
            "Escolha outra urgência ou outro material."
        );

        return;

    }


    hideSectionMessage("orders");

    visible.forEach(o => grid.appendChild(createOrderCard(o)));

}


// Aceitar / Recusar

let pedidoSelecionado = null;

const acceptOrderModal = bootstrap.Modal.getOrCreateInstance(
    document.getElementById("acceptOrderModal")
);

const acceptPrinterSelect = document.getElementById("acceptPrinterSelect");
const acceptPrinterError = document.getElementById("acceptPrinterError");
const confirmAcceptOrder = document.getElementById("confirmAcceptOrder");


document.getElementById("ordersGrid").addEventListener("click", async event => {

    const button = event.target.closest("button[data-action]");

    if (!button) return;

    const action = button.dataset.action;
    const id = button.dataset.id;

    // Ao aceitar, primeiro abre a seleção de impressora
    if (action === "aceitar") {

        const pedido = orders.find(o => o.id === id);

        if (!pedido) return;

        const impressorasDisponiveis = printers.filter(p =>
            p.status === "LIVRE" &&
            Array.isArray(p.materiais) &&
            p.materiais.includes(pedido.material)
        );

        if (impressorasDisponiveis.length === 0) {
            showToast("Nenhuma impressora livre imprime esse material.");
            return;
        }

        pedidoSelecionado = id;

        acceptPrinterSelect.innerHTML = "";

        acceptPrinterSelect.appendChild(
            new Option("Selecione uma impressora...", "")
        );

        impressorasDisponiveis.forEach(impressora => {

            acceptPrinterSelect.appendChild(
                new Option(
                    `${impressora.nome} — ${impressora.materiais.join(", ")}`,
                    impressora.id
                )
            );

        });

        acceptPrinterError.classList.add("d-none");

        acceptOrderModal.show();

        return;
    }

    // Recusar pedido
    const buttons = button.parentElement.querySelectorAll("button");

    buttons.forEach(b => b.disabled = true);

    try {

        await fonte.recusar(id);

        await loadPanel();

        showToast("Pedido recusado.");

    } catch (error) {

        console.error("Falha ao recusar o pedido:", error);

        buttons.forEach(b => b.disabled = false);

        showToast("Não foi possível recusar o pedido. Tente novamente.");

    }

});


// Confirmar impressora e aceitar pedido

confirmAcceptOrder.addEventListener("click", async () => {

    const idImpressora = acceptPrinterSelect.value;

    if (!idImpressora) {
        acceptPrinterError.classList.remove("d-none");
        return;
    }

    confirmAcceptOrder.disabled = true;

    try {

        await fonte.aceitar(pedidoSelecionado, idImpressora);

        acceptOrderModal.hide();

        await loadPanel();

        showToast("Pedido aceito! Ele passou para Em produção.");

        pedidoSelecionado = null;

    } catch (error) {

        console.error("Falha ao aceitar o pedido:", error);

        if (error.status === 409) {
            showToast("O pedido ou a impressora não está mais disponível.");
            acceptOrderModal.hide();
            await loadPanel();

        } else if (error.status === 422) {
            showToast("A impressora selecionada não é compatível com o material.");

        } else {
            showToast("Não foi possível aceitar o pedido. Tente novamente.");
        }

    } finally {

        confirmAcceptOrder.disabled = false;

    }

});
// ==========================================
// ABA: EM PRODUÇÃO
// ==========================================

function metaItem(iconClass, text) {

    const item = el("span", "meta-item");

    item.appendChild(el("i", `bi ${iconClass}`));

    item.appendChild(el("span", "", text));

    return item;

}


function createProductionRow(o) {

    const row = el("div", "production-row");


    const icon = el("div", "production-icon");

    icon.appendChild(el("i", "bi bi-check-lg"));

    row.appendChild(icon);


    const main = el("div", "production-main");

    main.appendChild(el("div", "production-title", `${o.tipoProtese} — ${o.paciente}`));

    if (o.impressora) {
        main.appendChild(
            el("div", "production-sub", `Impressora: ${o.impressora}`)
        );
    }

    main.appendChild(el(
        "div",
        "production-sub",
        [o.unidade, `#${formatId(o.id)}`].filter(Boolean).join(" · ")
    ));

    row.appendChild(main);


    const meta = el("div", "production-meta");


    if (Number.isFinite(o.tempoEstimadoMin) && o.tempoEstimadoMin > 0) {
        meta.appendChild(metaItem("bi-clock", formatDuration(o.tempoEstimadoMin)));
    }


    const material = [];

    if (Number.isFinite(o.filamentoGramas) && o.filamentoGramas > 0) material.push(`${o.filamentoGramas}g`);

    if (o.material) material.push(o.material);

    if (material.length > 0) meta.appendChild(metaItem("bi-bullseye", material.join(" ")));


    if (URGENCY_LABEL[o.urgencia]) meta.appendChild(urgencyBadge(o.urgencia));

    meta.appendChild(el("span", "status-pill", "Em produção"));

    const pronto = el("button", "btn-accept-order", "Marcar como pronto");

    pronto.type = "button";
    pronto.dataset.action = "pronto";
    pronto.dataset.id = o.id;

    meta.appendChild(pronto);

    row.appendChild(meta);


    return row;

}


function renderProduction() {

    const list = document.getElementById("productionList");

    const summary = document.getElementById("resourceSummary");

    list.innerHTML = "";


    if (production.length === 0) {

        showSectionMessage(
            "production",
            "Nenhum pedido em produção.",
            "Quando você aceitar um pedido da fila, ele aparecerá aqui."
        );

        summary.classList.add("d-none");

        return;

    }


    hideSectionMessage("production");

    production.forEach(o => list.appendChild(createProductionRow(o)));


    // Resumo de recursos comprometidos

    const filament = sumKnown(production, "filamentoGramas");

    setText("summaryFilament", filament === null ? "—" : `${filament}g`);


    setText(
        "summaryPrinters",
        printers.length > 0 ? printers.filter(p => p.status === "OCUPADA").length : "—"
    );


    const minutes = sumKnown(production, "tempoEstimadoMin");

    setText("summaryHours", minutes === null ? "—" : `${Math.floor(minutes / 60)}h`);


    summary.classList.remove("d-none");

}

document.getElementById("productionList").addEventListener("click", async event => {

    const button = event.target.closest('button[data-action="pronto"]');

    if (!button) return;

    const id = button.dataset.id;

    button.disabled = true;

    try {

        await fonte.pronto(id);

        await loadPanel();

        showToast("Pedido marcado como pronto!");

    } catch (error) {

        console.error("Falha ao marcar pedido como pronto:", error);

        button.disabled = false;

        showToast("Não foi possível atualizar o pedido. Tente novamente.");

    }

});

// ==========================================
// ABA: MINHAS IMPRESSORAS
// ==========================================

function createPrinterCard(p) {

    const col = el("div", "col-12 col-sm-6 col-xl-3");

    const card = el("div", "printer-card");


    const thumb = el("div", "printer-thumb");

    thumb.appendChild(el("i", "bi bi-printer"));

    card.appendChild(thumb);


    card.appendChild(el("h3", "printer-name", p.nome));


    if (Array.isArray(p.materiais) && p.materiais.length > 0) {

        card.appendChild(el("p", "printer-material", `Material: ${p.materiais.join(", ")}`));

    }


    const [label, cssClass] = PRINTER_STATUS[p.status] ?? [p.status, "is-free"];

    const status = el("span", `printer-status ${cssClass}`);

    status.appendChild(el("span", "dot"));

    status.appendChild(document.createTextNode(label));

    card.appendChild(status);


    col.appendChild(card);

    return col;

}


function renderPrinters() {

    const grid = document.getElementById("printersGrid");

    grid.innerHTML = "";


    if (printers.length === 0) {

        setText("printersSubtitle", "");

        showSectionMessage(
            "printers",
            "Nenhuma impressora cadastrada.",
            "Clique em “Nova impressora” para cadastrar a primeira."
        );

        return;

    }


    const free = printers.filter(p => p.status === "LIVRE").length;

    setText(
        "printersSubtitle",
        `${free} de ${printers.length} ${printers.length === 1 ? "impressora disponível" : "impressoras disponíveis"}.`
    );


    hideSectionMessage("printers");

    printers.forEach(p => grid.appendChild(createPrinterCard(p)));

}


// ------------------------------------------
// Formulário: nova impressora
// ------------------------------------------

const printerForm = document.getElementById("printerForm");

const printerMaterialError = document.getElementById("printerMaterialError");


function selectedPrinterMaterials() {

    return [...printerForm.querySelectorAll('input[name="printerMaterial"]:checked')].map(i => i.value);

}


function numberOrNull(id) {

    const value = document.getElementById(id).value;

    return value === "" ? null : Number(value);

}


printerForm.querySelectorAll('input[name="printerMaterial"]').forEach(input => {

    input.addEventListener("change", () => {

        if (selectedPrinterMaterials().length > 0) printerMaterialError.classList.remove("mostrar");

    });

});


printerForm.addEventListener("submit", async event => {

    event.preventDefault();


    // Campos comuns

    printerForm.querySelectorAll(".form-control, .form-select").forEach(field => {

        field.classList.toggle("is-invalid", !field.checkValidity());

    });


    const materials = selectedPrinterMaterials();

    printerMaterialError.classList.toggle("mostrar", materials.length === 0);


    if (!printerForm.checkValidity() || materials.length === 0) return;


    const data = {

        nome: document.getElementById("printerName").value.trim(),

        marca: document.getElementById("printerBrand").value.trim() || null,

        modelo: document.getElementById("printerModel").value.trim() || null,

        tecnologia: document.getElementById("printerTech").value,

        materiais: materials,

        volumeXmm: numberOrNull("printerX"),

        volumeYmm: numberOrNull("printerY"),

        volumeZmm: numberOrNull("printerZ"),

        diametroBicoMm: numberOrNull("printerNozzle"),

        status: document.getElementById("printerStatus").value

    };


    const submitButton = document.getElementById("submitPrinter");

    submitButton.disabled = true;


    try {

        await fonte.criarImpressora(data);

        await loadPanel();

        bootstrap.Modal
            .getOrCreateInstance(document.getElementById("printerModal"))
            .hide();

        showToast("Impressora cadastrada com sucesso!");

    } catch (error) {

        console.error("Falha ao cadastrar impressora:", error);

        showToast("Não foi possível cadastrar a impressora. Tente novamente.");

    } finally {

        submitButton.disabled = false;

    }

});


// Ao fechar o modal, limpa o formulário

document.getElementById("printerModal").addEventListener("hidden.bs.modal", () => {

    printerForm.reset();

    printerForm.querySelectorAll(".is-invalid").forEach(field => field.classList.remove("is-invalid"));

    printerMaterialError.classList.remove("mostrar");

});


// ==========================================
// CARREGAR TUDO
// ==========================================

function renderAll() {

    renderStats();

    renderFilters();

    renderOrders();

    renderProduction();

    renderPrinters();

}


async function loadPanel() {

    if (!fonte) {

        showLoadError(
            "Não foi possível identificar o fabricante.",
            "Acesse pelo login do fabricante para ver os pedidos."
        );

        return;

    }


    try {

        const panel = await fonte.carregarPainel();

        orders = panel.pedidos ?? [];

        production = panel.producao ?? [];

        printers = panel.impressoras ?? [];

        renderAll();

    } catch (error) {

        console.error("Falha ao carregar o painel:", error);


        if (error.status === 403 || error.status === 404) {

            showLoadError(
                "Fabricante não encontrado ou ainda não aprovado.",
                "Quando a AACD aprovar o seu cadastro, os pedidos aparecerão aqui."
            );

            return;

        }


        showLoadError(
            "Não foi possível carregar os dados.",
            "Verifique se o servidor está rodando e tente novamente."
        );

    }

}


// ==========================================
// TROCA DE ABAS
// ==========================================

const SECTIONS = {

    "fila": "filaSection",

    "producao": "producaoSection",

    "impressoras": "impressorasSection"

};


document.querySelectorAll(".nav-link").forEach(link => {

    link.addEventListener("click", event => {

        event.preventDefault();


        document.querySelectorAll(".nav-link").forEach(item => {

            item.classList.remove("active");

        });

        link.classList.add("active");


        Object.values(SECTIONS).forEach(id => {

            document.getElementById(id).classList.add("d-none");

        });

        document.getElementById(SECTIONS[link.dataset.section]).classList.remove("d-none");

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

loadPanel();