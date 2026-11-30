
"use strict";

/* =========================================================
   FLUFFY COMMUNITY - STATUS SYSTEM
   Desenvolvido para monitoramento do Fluffy Community.

   Atualização da página: 60 segundos.
   Timeout das verificações: 10 segundos.

   IMPORTANTE:
   Algumas verificações precisam de uma Edge Function
   para fornecer resultados completos e histórico real.
========================================================= */

const STATUS_CONFIG = {
    supabaseUrl: "https://wnihobtfpmabgfwoddye.supabase.co",

    supabasePublishableKey:
        "sb_publishable_Y-S1kbAXQE-Y4j-seMaHrQ_u_vUoTFF",

    websiteUrl:
        "https://dieguinho-fox.github.io/Fluffy-Community/",

    githubOwner: "dieguinho-fox",
    githubRepository: "Fluffy-Community",

    refreshInterval: 60 * 1000,
    requestTimeout: 10 * 1000,
    realtimeTimeout: 7 * 1000
};


/* =========================================================
   ELEMENTOS DA PÁGINA
========================================================= */

const STATUS_ELEMENTS = {
    overall: document.querySelector("#overall-status"),
    description: document.querySelector("#overall-description"),
    lastUpdated: document.querySelector("#last-updated"),
    refreshButton: document.querySelector("#refresh-button"),
    history: document.querySelector("#history-list"),
    historyEmpty: document.querySelector("#history-empty")
};


/* =========================================================
   ESTADOS
========================================================= */

const STATUS_LABELS = {
    operational: "Operacional",
    degraded: "Instabilidade",
    down: "Indisponível",
    pending: "Verificando...",
    unknown: "Aguardando integração"
};

const STATUS_ICONS = {
    operational: "●",
    degraded: "●",
    down: "●",
    pending: "◌",
    unknown: "○"
};

let isRefreshing = false;
let refreshTimer = null;

const serviceResults = {};


/* =========================================================
   UTILITÁRIOS
========================================================= */

function timeoutPromise(milliseconds) {
    return new Promise((_, reject) => {
        setTimeout(() => {
            reject(new Error("Tempo limite excedido."));
        }, milliseconds);
    });
}


async function fetchWithTimeout(url, options = {}) {
    return Promise.race([
        fetch(url, options),
        timeoutPromise(STATUS_CONFIG.requestTimeout)
    ]);
}


function getCurrentTime() {
    return new Date().toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });
}


function setServiceStatus(service, status, message = "") {
    serviceResults[service] = {
        status,
        message,
        updatedAt: new Date()
    };

    updateServiceElement(service, status, message);
    updateOverallStatus();
}


function updateServiceElement(service, status, message) {
    const element = document.querySelector(
        `[data-service="${service}"]`
    );

    if (!element) {
        return;
    }

    const statusElement =
        element.querySelector("[data-status]") ||
        element.querySelector(".service-status");

    const messageElement =
        element.querySelector("[data-message]") ||
        element.querySelector(".service-message");

    if (statusElement) {
        statusElement.textContent = STATUS_LABELS[status] || status;

        statusElement.className =
            "service-status status-" + status;
    }

    if (messageElement && message) {
        messageElement.textContent = message;
    }

    element.setAttribute("data-state", status);
}


/* =========================================================
   STATUS GERAL
========================================================= */

function updateOverallStatus() {
    const results = Object.values(serviceResults);

    if (results.length === 0) {
        return;
    }

    const checkedResults = results.filter(result =>
        result.status !== "unknown" &&
        result.status !== "pending"
    );

    if (checkedResults.length === 0) {
        updateOverallElement(
            "pending",
            "Aguardando verificações dos serviços."
        );

        return;
    }

    const hasDown = checkedResults.some(
        result => result.status === "down"
    );

    const hasDegraded = checkedResults.some(
        result => result.status === "degraded"
    );

    const hasOperational = checkedResults.some(
        result => result.status === "operational"
    );

    if (hasDown) {
        updateOverallElement(
            "down",
            "Um ou mais serviços estão indisponíveis."
        );

        return;
    }

    if (hasDegraded) {
        updateOverallElement(
            "degraded",
            "Um ou mais serviços apresentam instabilidade."
        );

        return;
    }

    if (hasOperational) {
        updateOverallElement(
            "operational",
            "Todos os serviços verificados estão operacionais."
        );

        return;
    }

    updateOverallElement(
        "unknown",
        "Não foi possível determinar o estado dos serviços."
    );
}


function updateOverallElement(status, description) {
    const overall = STATUS_ELEMENTS.overall;
    const descriptionElement = STATUS_ELEMENTS.description;

    if (overall) {
        overall.textContent = STATUS_LABELS[status];

        overall.className =
            "overall-status status-" + status;
    }

    if (descriptionElement) {
        descriptionElement.textContent = description;
    }
}


/* =========================================================
   SUPABASE - AUTH
========================================================= */

async function checkAuth() {
    const url =
        STATUS_CONFIG.supabaseUrl + "/auth/v1/health";

    try {
        const response = await fetchWithTimeout(url, {
            method: "GET",
            headers: {
                "apikey": STATUS_CONFIG.supabasePublishableKey
            }
        });

        if (response.ok) {
            setServiceStatus(
                "auth",
                "operational",
                "Serviço de autenticação respondendo normalmente."
            );
        } else {
            setServiceStatus(
                "auth",
                "degraded",
                "O serviço respondeu com HTTP " + response.status + "."
            );
        }

    } catch (error) {
        setServiceStatus(
            "auth",
            "down",
            "Não foi possível acessar o serviço de autenticação."
        );
    }
}


/* =========================================================
   SUPABASE - POSTGREST
========================================================= */

async function checkPostgrest() {
    const url =
        STATUS_CONFIG.supabaseUrl +
        "/rest/v1/profiles?select=id&limit=1";

    try {
        const response = await fetchWithTimeout(url, {
            method: "GET",
            headers: {
                "apikey": STATUS_CONFIG.supabasePublishableKey
            }
        });

        if (response.ok) {
            setServiceStatus(
                "postgrest",
                "operational",
                "API de dados respondendo normalmente."
            );

        } else if (
            response.status === 401 ||
            response.status === 403
        ) {
            setServiceStatus(
                "postgrest",
                "degraded",
                "A API respondeu, mas a consulta foi recusada. Verifique as permissões da tabela profiles."
            );

        } else {
            setServiceStatus(
                "postgrest",
                "degraded",
                "A API respondeu com HTTP " + response.status + "."
            );
        }

    } catch (error) {
        setServiceStatus(
            "postgrest",
            "down",
            "Não foi possível acessar a API de dados."
        );
    }
}


/* =========================================================
   SUPABASE - REALTIME
========================================================= */

function checkRealtime() {
    return new Promise(resolve => {
        let completed = false;
        let socket = null;

        const finish = (status, message) => {
            if (completed) {
                return;
            }

            completed = true;

            if (socket) {
                try {
                    socket.close();
                } catch (error) {
                    // Ignorar erros ao fechar a conexão.
                }
            }

            setServiceStatus(
                "realtime",
                status,
                message
            );

            resolve();
        };

        const timeout = setTimeout(() => {
            finish(
                "down",
                "Tempo limite ao conectar ao Realtime."
            );
        }, STATUS_CONFIG.realtimeTimeout);

        const realtimeUrl =
            STATUS_CONFIG.supabaseUrl
                .replace("https://", "wss://")
                .replace("http://", "ws://") +
            "/realtime/v1/websocket?apikey=" +
            encodeURIComponent(
                STATUS_CONFIG.supabasePublishableKey
            ) +
            "&vsn=1.0.0";

        try {
            socket = new WebSocket(realtimeUrl);

            socket.onopen = () => {
                clearTimeout(timeout);

                finish(
                    "operational",
                    "Conexão WebSocket estabelecida."
                );
            };

            socket.onerror = () => {
                clearTimeout(timeout);

                finish(
                    "down",
                    "Falha ao estabelecer conexão com o Realtime."
                );
            };

            socket.onclose = () => {
                if (!completed) {
                    clearTimeout(timeout);

                    finish(
                        "down",
                        "A conexão com o Realtime foi encerrada."
                    );
                }
            };

        } catch (error) {
            clearTimeout(timeout);

            finish(
                "down",
                "Não foi possível iniciar a conexão WebSocket."
            );
        }
    });
}


/* =========================================================
   GITHUB PAGES - SITE
========================================================= */

async function checkGitHubPages() {
    try {
        const response = await fetchWithTimeout(
            STATUS_CONFIG.websiteUrl,
            {
                method: "GET",
                cache: "no-store"
            }
        );

        if (response.ok) {
            setServiceStatus(
                "github-pages",
                "operational",
                "O site está acessível."
            );

        } else {
            setServiceStatus(
                "github-pages",
                "down",
                "O site respondeu com HTTP " + response.status + "."
            );
        }

    } catch (error) {
        setServiceStatus(
            "github-pages",
            "down",
            "Não foi possível acessar o site."
        );
    }
}


/* =========================================================
   GITHUB PAGES - ÚLTIMO BUILD
========================================================= */

async function checkGitHubPagesBuild() {
    const url =
        "https://api.github.com/repos/" +
        STATUS_CONFIG.githubOwner +
        "/" +
        STATUS_CONFIG.githubRepository +
        "/pages/builds/latest";

    try {
        const response = await fetchWithTimeout(url, {
            method: "GET",
            headers: {
                "Accept": "application/vnd.github+json"
            }
        });

        if (response.status === 404) {
            setServiceStatus(
                "github-build",
                "unknown",
                "Não foi possível consultar o último build."
            );

            return;
        }

        if (!response.ok) {
            setServiceStatus(
                "github-build",
                "degraded",
                "A API do GitHub respondeu com HTTP " +
                response.status + "."
            );

            return;
        }

        const data = await response.json();

        if (data.status === "built") {
            setServiceStatus(
                "github-build",
                "operational",
                "O último build do GitHub Pages foi concluído."
            );

        } else if (
            data.status === "building"
        ) {
            setServiceStatus(
                "github-build",
                "degraded",
                "Um novo build está em andamento."
            );

        } else {
            setServiceStatus(
                "github-build",
                "degraded",
                "O último build não foi concluído normalmente."
            );
        }

    } catch (error) {
        setServiceStatus(
            "github-build",
            "unknown",
            "Não foi possível consultar o build."
        );
    }
}


/* =========================================================
   GITHUB ACTIONS
========================================================= */

async function checkGitHubActions() {
    const url =
        "https://api.github.com/repos/" +
        STATUS_CONFIG.githubOwner +
        "/" +
        STATUS_CONFIG.githubRepository +
        "/actions/runs?per_page=1";

    try {
        const response = await fetchWithTimeout(url, {
            method: "GET",
            headers: {
                "Accept": "application/vnd.github+json"
            }
        });

        if (!response.ok) {
            setServiceStatus(
                "github-actions",
                "degraded",
                "Não foi possível consultar o GitHub Actions."
            );

            return;
        }

        const data = await response.json();

        const runs = data.workflow_runs || [];

        if (runs.length === 0) {
            setServiceStatus(
                "github-actions",
                "unknown",
                "Nenhuma execução encontrada."
            );

            return;
        }

        const latestRun = runs[0];

        if (latestRun.status !== "completed") {
            setServiceStatus(
                "github-actions",
                "degraded",
                "Uma execução do GitHub Actions está em andamento."
            );

            return;
        }

        if (
            latestRun.conclusion === "success" ||
            latestRun.conclusion === "neutral" ||
            latestRun.conclusion === "skipped"
        ) {
            setServiceStatus(
                "github-actions",
                "operational",
                "A última execução foi concluída com sucesso."
            );

        } else {
            setServiceStatus(
                "github-actions",
                "degraded",
                "A última execução terminou com resultado: " +
                latestRun.conclusion + "."
            );
        }

    } catch (error) {
        setServiceStatus(
            "github-actions",
            "unknown",
            "Não foi possível consultar as execuções."
        );
    }
}


/* =========================================================
   DNS
========================================================= */

function checkDNS() {
    setServiceStatus(
        "dns",
        "unknown",
        "Verificação DNS individual não aplicável ao domínio github.io."
    );
}


/* =========================================================
   SERVIÇOS QUE PRECISAM DO BACKEND
========================================================= */

function setBackendPending() {
    const pendingServices = [
        "server",
        "database",
        "storage",
        "edge-functions"
    ];

    pendingServices.forEach(service => {
        setServiceStatus(
            service,
            "unknown",
            "Aguardando integração com o backend de monitoramento."
        );
    });
}


/* =========================================================
   EXECUTAR TODAS AS VERIFICAÇÕES
========================================================= */

async function refreshStatus() {
    if (isRefreshing) {
        return;
    }

    isRefreshing = true;

    if (STATUS_ELEMENTS.refreshButton) {
        STATUS_ELEMENTS.refreshButton.disabled = true;
        STATUS_ELEMENTS.refreshButton.textContent = "Verificando...";
    }

    const checks = [
        checkAuth(),
        checkPostgrest(),
        checkRealtime(),
        checkGitHubPages(),
        checkGitHubPagesBuild(),
        checkGitHubActions()
    ];

    setBackendPending();
    checkDNS();

    await Promise.allSettled(checks);

    updateOverallStatus();
    updateLastUpdated();

    isRefreshing = false;

    if (STATUS_ELEMENTS.refreshButton) {
        STATUS_ELEMENTS.refreshButton.disabled = false;
        STATUS_ELEMENTS.refreshButton.textContent = "Atualizar";
    }
}


/* =========================================================
   DATA DA ÚLTIMA ATUALIZAÇÃO
========================================================= */

function updateLastUpdated() {
    if (!STATUS_ELEMENTS.lastUpdated) {
        return;
    }

    STATUS_ELEMENTS.lastUpdated.textContent =
        "Última atualização: " + getCurrentTime();
}


/* =========================================================
   INICIALIZAÇÃO
========================================================= */

function initializeStatusPage() {
    document.querySelectorAll("[data-service]").forEach(element => {
        const service = element.getAttribute("data-service");

        if (!service) {
            return;
        }

        setServiceStatus(
            service,
            "pending",
            "Aguardando verificação..."
        );
    });

    if (STATUS_ELEMENTS.refreshButton) {
        STATUS_ELEMENTS.refreshButton.addEventListener(
            "click",
            refreshStatus
        );
    }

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
   INICIAR QUANDO O HTML ESTIVER CARREGADO
========================================================= */

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initializeStatusPage
    );
} else {
    initializeStatusPage();
}
