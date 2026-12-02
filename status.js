
"use strict";

/* =========================================================
   FLUFFY COMMUNITY - STATUS SYSTEM

   Monitoramento:
   - Fonte principal: Supabase status_checks
   - Fonte alternativa: status-fallback.json
   - Atualização da página: 60 segundos
   - Histórico: últimas 24 horas
   - Histórico visual: 30 períodos
========================================================= */

const STATUS_CONFIG = {
    supabaseUrl: "https://wnihobtfpmabgfwoddye.supabase.co",

    supabasePublishableKey:
        "sb_publishable_Y-S1kbAXQE-Y4j-seMaHrQ_u_vUoTFF",

    table: "status_checks",

    fallbackUrl: "./status-fallback.json",

    refreshInterval: 60 * 1000,

    requestTimeout: 15000,

    historyHours: 24,

    historyBars: 30,

    pageSize: 1000,

    maxHistoryRecords: 5000
};


/* =========================================================
   ELEMENTOS DA PÁGINA
========================================================= */

const STATUS_ELEMENTS = {
    overallTitle: document.querySelector("#overallTitle"),
    overallBadge: document.querySelector("#overallBadge"),
    overallDot: document.querySelector("#overallDot"),
    overallLabel: document.querySelector("#overallLabel"),
    description: document.querySelector("#overallDescription"),

    lastUpdated: document.querySelector("#lastUpdated"),

    refreshButton: document.querySelector("#refreshButton"),

    history: document.querySelector("#historyBars"),
    historyEmpty: document.querySelector("#historyEmpty"),
    historyLegend: document.querySelector("#historyLegend"),

    monitoringMessage: document.querySelector("#monitoringMessage")
};


/* =========================================================
   CONFIGURAÇÕES VISUAIS
========================================================= */

const STATUS_LABELS = {
    operational: "Operacional",
    degraded: "Instabilidade",
    down: "Indisponível",
    pending: "Verificando...",
    unknown: "Desconhecido"
};

const STATUS_COLORS = {
    operational: "#48c985",
    degraded: "#e5ad55",
    down: "#f06d75",
    pending: "#e5ad55",
    unknown: "#8792a4"
};

const STATUS_PRIORITY = {
    operational: 1,
    unknown: 2,
    degraded: 3,
    down: 4
};


/* =========================================================
   ESTADO INTERNO
========================================================= */

let isRefreshing = false;
let refreshTimer = null;

let latestResults = {};

let historyRecords = [];

let currentDataSource = "supabase";


/* =========================================================
   UTILITÁRIOS
========================================================= */

function formatDate(date) {
    return new Date(date).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });
}


function formatLatency(milliseconds) {
    if (
        milliseconds === null ||
        milliseconds === undefined ||
        !Number.isFinite(Number(milliseconds))
    ) {
        return "--";
    }

    return Math.round(Number(milliseconds)) + " ms";
}


function getStatusLabel(status) {
    return STATUS_LABELS[status] || "Desconhecido";
}


function normalizeServiceId(serviceId) {
    if (serviceId === "dns") {
        return "github-dns";
    }

    return serviceId;
}


function getServiceElement(serviceId) {
    const normalizedId = normalizeServiceId(serviceId);

    return document.querySelector(
        `[data-service="${normalizedId}"]`
    );
}


function getStatusColor(status) {
    return STATUS_COLORS[status] || STATUS_COLORS.unknown;
}


/* =========================================================
   REQUISIÇÕES HTTP
========================================================= */

async function fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();

    const timeout = setTimeout(() => {
        controller.abort();
    }, STATUS_CONFIG.requestTimeout);

    try {
        return await fetch(url, {
            ...options,
            signal: controller.signal
        });

    } finally {
        clearTimeout(timeout);
    }
}


/* =========================================================
   SUPABASE - BUSCAR HISTÓRICO
========================================================= */

async function fetchStatusHistory() {
    const since = new Date(
        Date.now() -
        STATUS_CONFIG.historyHours * 60 * 60 * 1000
    );

    const query = new URLSearchParams({
        select:
            "service_id,status,message,response_time_ms,checked_at",

        checked_at: "gte." + since.toISOString(),

        order: "checked_at.desc",

        limit: String(STATUS_CONFIG.maxHistoryRecords)
    });

    const url =
        STATUS_CONFIG.supabaseUrl +
        "/rest/v1/" +
        STATUS_CONFIG.table +
        "?" +
        query.toString();

    let records = [];
    let offset = 0;

    while (
        records.length < STATUS_CONFIG.maxHistoryRecords
    ) {
        const end =
            offset + STATUS_CONFIG.pageSize - 1;

        const response = await fetchWithTimeout(url, {
            method: "GET",

            headers: {
                "apikey": STATUS_CONFIG.supabasePublishableKey,
                "Accept": "application/json",
                "Range": offset + "-" + end
            },

            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error(
                "Supabase respondeu com HTTP " +
                response.status
            );
        }

        const page = await response.json();

        if (!Array.isArray(page)) {
            throw new Error(
                "Resposta inválida do banco de dados."
            );
        }

        records.push(...page);

        if (page.length < STATUS_CONFIG.pageSize) {
            break;
        }

        offset += STATUS_CONFIG.pageSize;
    }

    return records;
}


/* =========================================================
   IDENTIFICAR RESULTADO MAIS RECENTE
========================================================= */

function getLatestResults(records) {
    const latest = {};

    const sortedRecords = [...records].sort((a, b) => {
        return (
            new Date(b.checked_at).getTime() -
            new Date(a.checked_at).getTime()
        );
    });

    sortedRecords.forEach(record => {
        const serviceId = normalizeServiceId(
            record.service_id
        );

        if (!latest[serviceId]) {
            latest[serviceId] = record;
        }
    });

    return latest;
}


/* =========================================================
   BACKUP - BUSCAR STATUS ALTERNATIVO
========================================================= */

async function fetchFallbackStatus() {
    const url =
        STATUS_CONFIG.fallbackUrl +
        "?_=" +
        Date.now();

    const response = await fetchWithTimeout(url, {
        method: "GET",
        cache: "no-store"
    });

    if (!response.ok) {
        throw new Error(
            "Não foi possível carregar o backup. HTTP " +
            response.status
        );
    }

    const data = await response.json();

    if (
        !data ||
        !Array.isArray(data.services)
    ) {
        throw new Error(
            "Arquivo de contingência possui formato inválido."
        );
    }

    return data;
}


/* =========================================================
   BACKUP - APLICAR RESULTADOS
========================================================= */

function applyFallbackStatus(data) {
    const records = data.services.map(service => ({
        service_id: service.service_id,
        status: service.status || "unknown",
        message: service.message || "",
        response_time_ms: service.response_time_ms ?? null,
        checked_at:
            service.checked_at ||
            data.updated_at ||
            new Date().toISOString()
    }));

    latestResults = getLatestResults(records);

    historyRecords = [];

    currentDataSource = "github-actions";

    updateAllServices();

    updateOverallStatus();

    renderHistory([]);

    updateLastUpdated(records);

    const timestamp = data.updated_at
        ? formatDate(data.updated_at)
        : "indisponível";

    if (STATUS_ELEMENTS.monitoringMessage) {
        STATUS_ELEMENTS.monitoringMessage.textContent =
            "Modo de contingência ativo: dados fornecidos pelo GitHub Actions. " +
            "Última atualização do backup: " +
            timestamp +
            ". O histórico do Supabase está temporariamente indisponível.";
    }

    console.warn(
        "[Fluffy Status] Utilizando status-fallback.json."
    );
}


/* =========================================================
   ATUALIZAR SERVIÇOS
========================================================= */

function updateServiceElement(serviceId, record) {
    const element = getServiceElement(serviceId);

    if (!element) {
        return;
    }

    const status = record.status || "unknown";

    const indicator = element.querySelector(
        ".service-indicator"
    );

    const stateElement = element.querySelector(
        ".service-state"
    );

    const latencyElement = element.querySelector(
        ".service-latency"
    );

    const descriptionElement = element.querySelector(
        ".service-description"
    );

    if (indicator) {
        indicator.className =
            "service-indicator " + status;
    }

    if (stateElement) {
        stateElement.textContent =
            getStatusLabel(status);

        stateElement.className =
            "service-state " + status;
    }

    if (latencyElement) {
        latencyElement.textContent =
            formatLatency(record.response_time_ms);
    }

    if (
        descriptionElement &&
        record.message
    ) {
        descriptionElement.textContent =
            record.message;
    }

    element.setAttribute(
        "data-state",
        status
    );

    element.setAttribute(
        "title",
        "Última verificação: " +
        formatDate(record.checked_at)
    );
}


function updateAllServices() {
    document.querySelectorAll("[data-service]").forEach(
        element => {
            const serviceId = element.getAttribute(
                "data-service"
            );

            const record = latestResults[serviceId];

            if (record) {
                updateServiceElement(
                    serviceId,
                    record
                );

            } else {
                updateServiceElement(
                    serviceId,
                    {
                        status: "unknown",
                        message: "Aguardando primeira verificação.",
                        response_time_ms: null,
                        checked_at: new Date().toISOString()
                    }
                );
            }
        }
    );
}


/* =========================================================
   STATUS GERAL
========================================================= */

function updateOverallStatus() {
    const results = Object.values(latestResults);

    if (results.length === 0) {
        setOverallStatus(
            "unknown",
            "Nenhuma verificação foi encontrada."
        );

        return;
    }

    const statuses = results.map(record =>
        record.status || "unknown"
    );

    const hasDown = statuses.includes("down");

    const hasDegraded = statuses.includes("degraded");

    const hasOperational = statuses.includes("operational");

    if (hasDown) {
        setOverallStatus(
            "down",
            "Um ou mais serviços estão indisponíveis."
        );

        return;
    }

    if (hasDegraded) {
        setOverallStatus(
            "degraded",
            "Um ou mais serviços apresentam instabilidade."
        );

        return;
    }

    if (hasOperational) {
        setOverallStatus(
            "operational",
            "Os serviços verificados estão operacionais."
        );

        return;
    }

    setOverallStatus(
        "unknown",
        "Aguardando resultados válidos do monitoramento."
    );
}


function setOverallStatus(status, description) {
    const label = getStatusLabel(status);

    if (STATUS_ELEMENTS.overallTitle) {
        STATUS_ELEMENTS.overallTitle.textContent =
            status === "operational"
                ? "Todos os sistemas funcionando"
                : status === "degraded"
                    ? "Instabilidade detectada"
                    : status === "down"
                        ? "Falha em um ou mais serviços"
                        : "Monitoramento indisponível";
    }

    if (STATUS_ELEMENTS.overallLabel) {
        STATUS_ELEMENTS.overallLabel.textContent = label;
    }

    if (STATUS_ELEMENTS.overallBadge) {
        STATUS_ELEMENTS.overallBadge.className =
            "overall-status " + status;
    }

    if (STATUS_ELEMENTS.overallDot) {
        STATUS_ELEMENTS.overallDot.className =
            "status-dot " + status;
    }

    if (STATUS_ELEMENTS.description) {
        STATUS_ELEMENTS.description.textContent =
            description;
    }
}


/* =========================================================
   HISTÓRICO - DETERMINAR ESTADO MAIS RECENTE
========================================================= */

function getWorstStatus(records) {
    if (!records.length) {
        return "unknown";
    }

    const latestByService = {};

    records.forEach(record => {
        const serviceId = normalizeServiceId(
            record.service_id
        );

        const currentTimestamp = new Date(
            record.checked_at
        ).getTime();

        const previous = latestByService[serviceId];

        if (
            !previous ||
            currentTimestamp >
            new Date(previous.checked_at).getTime()
        ) {
            latestByService[serviceId] = record;
        }
    });

    let worstStatus = "operational";

    Object.values(latestByService).forEach(record => {
        const status = record.status || "unknown";

        const currentPriority =
            STATUS_PRIORITY[status] || 2;

        const worstPriority =
            STATUS_PRIORITY[worstStatus] || 2;

        if (currentPriority > worstPriority) {
            worstStatus = status;
        }
    });

    return worstStatus;
}


/* =========================================================
   HISTÓRICO - GERAR 30 BARRAS
========================================================= */

function renderHistory(records) {
    const history = STATUS_ELEMENTS.history;
    const empty = STATUS_ELEMENTS.historyEmpty;
    const legend = STATUS_ELEMENTS.historyLegend;

    if (!history || !empty) {
        return;
    }

    history.innerHTML = "";

    if (!records.length) {
        history.hidden = true;

        if (legend) {
            legend.hidden = true;
        }

        empty.hidden = false;

        empty.textContent =
            currentDataSource === "github-actions"
                ? "Histórico temporariamente indisponível durante o modo de contingência."
                : "Nenhuma verificação foi encontrada nas últimas 24 horas.";

        return;
    }

    const now = Date.now();

    const period =
        STATUS_CONFIG.historyHours *
        60 * 60 * 1000 /
        STATUS_CONFIG.historyBars;

    const buckets = [];

    for (
        let i = 0;
        i < STATUS_CONFIG.historyBars;
        i++
    ) {
        const start =
            now -
            STATUS_CONFIG.historyHours * 60 * 60 * 1000 +
            i * period;

        const end = start + period;

        const bucketRecords = records.filter(record => {
            const timestamp =
                new Date(record.checked_at).getTime();

            return (
                timestamp >= start &&
                timestamp < end
            );
        });

        buckets.push({
            start,
            end,
            records: bucketRecords
        });
    }

    buckets.forEach(bucket => {
        const bar = document.createElement("div");

        bar.className = "history-bar";

        const status = getWorstStatus(
            bucket.records
        );

        bar.style.background =
            getStatusColor(status);

        const startText = formatDate(bucket.start);

        const endText = formatDate(bucket.end);

        if (bucket.records.length > 0) {
            bar.title =
                startText +
                " até " +
                endText +
                "\nEstado mais recente: " +
                getStatusLabel(status) +
                "\nVerificações: " +
                bucket.records.length;

        } else {
            bar.title =
                startText +
                " até " +
                endText +
                "\nNenhuma verificação registrada.";
        }

        history.appendChild(bar);
    });

    history.hidden = false;
    empty.hidden = true;

    if (legend) {
        legend.hidden = false;
    }
}


/* =========================================================
   ÚLTIMA ATUALIZAÇÃO
========================================================= */

function updateLastUpdated(records) {
    const element = STATUS_ELEMENTS.lastUpdated;

    if (!element) {
        return;
    }

    if (!records.length) {
        element.textContent =
            "Última verificação: indisponível";

        return;
    }

    const latestDate = new Date(
        records.reduce((latest, record) => {
            const timestamp =
                new Date(record.checked_at).getTime();

            return Math.max(latest, timestamp);
        }, 0)
    );

    element.textContent =
        "Última verificação: " +
        formatDate(latestDate);
}


/* =========================================================
   MENSAGEM DO PAINEL
========================================================= */

function updateMonitoringMessage(records) {
    const element = STATUS_ELEMENTS.monitoringMessage;

    if (!element) {
        return;
    }

    if (!records.length) {
        element.textContent =
            "Aguardando os primeiros resultados do monitoramento automático.";

        return;
    }

    const latestDate = Math.max(
        ...records.map(record =>
            new Date(record.checked_at).getTime()
        )
    );

    const age = Date.now() - latestDate;

    const fifteenMinutes = 15 * 60 * 1000;

    if (age > fifteenMinutes) {
        element.textContent =
            "Atenção: os dados do monitoramento estão desatualizados.";

    } else {
        element.textContent =
            "Monitoramento automático ativo. Os dados são atualizados periodicamente.";
    }
}


/* =========================================================
   ATUALIZAR PAINEL COMPLETO
========================================================= */

async function refreshStatus() {
    if (isRefreshing) {
        return;
    }

    isRefreshing = true;

    const button = STATUS_ELEMENTS.refreshButton;

    if (button) {
        button.disabled = true;
        button.textContent = "Verificando...";
    }

    if (STATUS_ELEMENTS.monitoringMessage) {
        STATUS_ELEMENTS.monitoringMessage.textContent =
            "Consultando os resultados do monitoramento...";
    }

    try {
        const records = await fetchStatusHistory();

        historyRecords = records;

        latestResults = getLatestResults(records);

        currentDataSource = "supabase";

        updateAllServices();

        updateOverallStatus();

        renderHistory(historyRecords);

        updateLastUpdated(historyRecords);

        updateMonitoringMessage(historyRecords);

    } catch (error) {
        console.error(
            "[Fluffy Status] Erro ao consultar Supabase:",
            error
        );

        try {
            const fallback = await fetchFallbackStatus();

            applyFallbackStatus(fallback);

        } catch (fallbackError) {
            console.error(
                "[Fluffy Status] Erro ao consultar backup:",
                fallbackError
            );

            if (STATUS_ELEMENTS.monitoringMessage) {
                STATUS_ELEMENTS.monitoringMessage.textContent =
                    "Não foi possível consultar o Supabase nem o monitoramento de contingência.";
            }

            if (STATUS_ELEMENTS.historyEmpty) {
                STATUS_ELEMENTS.historyEmpty.hidden = false;

                STATUS_ELEMENTS.historyEmpty.textContent =
                    "Não foi possível carregar o histórico.";
            }

            if (STATUS_ELEMENTS.history) {
                STATUS_ELEMENTS.history.hidden = true;
            }

            if (STATUS_ELEMENTS.historyLegend) {
                STATUS_ELEMENTS.historyLegend.hidden = true;
            }

            latestResults = {};

            updateAllServices();

            setOverallStatus(
                "unknown",
                "O monitoramento principal e o backup estão indisponíveis."
            );

            if (STATUS_ELEMENTS.lastUpdated) {
                STATUS_ELEMENTS.lastUpdated.textContent =
                    "Última verificação: indisponível";
            }
        }

    } finally {
        isRefreshing = false;

        if (button) {
            button.disabled = false;
            button.textContent = "↻ Atualizar";
        }
    }
}


/* =========================================================
   INICIALIZAÇÃO
========================================================= */

function initializeStatusPage() {
    if (STATUS_ELEMENTS.refreshButton) {
        STATUS_ELEMENTS.refreshButton.addEventListener(
            "click",
            refreshStatus
        );
    }

    document.querySelectorAll("[data-service]").forEach(
        element => {
            const indicator = element.querySelector(
                ".service-indicator"
            );

            const state = element.querySelector(
                ".service-state"
            );

            if (indicator) {
                indicator.className =
                    "service-indicator pending";
            }

            if (state) {
                state.textContent = "Aguardando";

                state.className =
                    "service-state pending";
            }
        }
    );

    refreshStatus();

    if (refreshTimer) {
        clearInterval(refreshTimer);
    }

    refreshTimer = setInterval(
        refreshStatus,
        STATUS_CONFIG.refreshInterval
    );
}


/* =========================================================
   INICIAR
========================================================= */

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initializeStatusPage
    );

} else {
    initializeStatusPage();
}
