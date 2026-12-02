
"use strict";

/*
=========================================================
 FLUFFY COMMUNITY - BACKUP MONITOR

 Executado pelo GitHub Actions a cada 5 minutos.

 Funções:
 - Detectar indisponibilidade do Supabase.
 - Verificar individualmente os serviços Supabase.
 - Verificar Edge Functions.
 - Verificar serviços externos.
 - Salvar verificações no Supabase quando disponível.
 - Manter status-fallback.json atualizado.
 - Evitar alterações no JSON quando os estados não mudarem.
=========================================================
*/

const CONFIG = {
    supabaseUrl: (process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
    supabaseKey: process.env.SUPABASE_ANON_KEY,
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,

    githubOwner: "dieguinho-fox",
    githubRepo: "Fluffy-Community",

    githubPagesUrl:
        "https://dieguinho-fox.github.io/Fluffy-Community/",

    dnsDomain: "dieguinho-fox.github.io",

    edgeFunctionName: "status-monitor",

    fallbackFile: "status-fallback.json",

    timeout: 10000
};

const results = [];

function now() {
    return new Date().toISOString();
}

async function request(url, options = {}) {
    const controller = new AbortController();

    const timeout = setTimeout(
        () => controller.abort(),
        CONFIG.timeout
    );

    const started = Date.now();

    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal
        });

        return {
            response,
            elapsed: Date.now() - started
        };
    } finally {
        clearTimeout(timeout);
    }
}

function addResult(
    service_id,
    status,
    message,
    response_time_ms = null
) {
    results.push({
        service_id,
        status,
        message,
        response_time_ms,
        checked_at: now()
    });
}

function isSuccessful(response) {
    return response.status >= 200 && response.status < 400;
}

function supabaseHeaders() {
    return {
        apikey: CONFIG.supabaseKey,
        Authorization: `Bearer ${CONFIG.supabaseKey}`
    };
}

/* =====================================================
   SUPABASE - DISPONIBILIDADE GERAL
===================================================== */

async function checkSupabaseProject() {
    if (!CONFIG.supabaseUrl || !CONFIG.supabaseKey) {
        throw new Error(
            "SUPABASE_URL ou SUPABASE_ANON_KEY não configurada."
        );
    }

    const url =
        `${CONFIG.supabaseUrl}/rest/v1/status_checks?select=id&limit=1`;

    const { response, elapsed } = await request(url, {
        headers: supabaseHeaders()
    });

    if (!isSuccessful(response)) {
        const body = await response.text();

        throw new Error(
            `Supabase indisponível (HTTP ${response.status}): ${body.slice(0, 200)}`
        );
    }

    addResult(
        "server",
        "operational",
        "Projeto Supabase acessível.",
        elapsed
    );

    return true;
}

/* =====================================================
   SUPABASE - SERVIÇOS INDIVIDUAIS
===================================================== */

async function checkAuth() {
    try {
        const { response, elapsed } = await request(
            `${CONFIG.supabaseUrl}/auth/v1/health`,
            { headers: supabaseHeaders() }
        );

        addResult(
            "auth",
            isSuccessful(response) ? "operational" : "down",
            isSuccessful(response)
                ? "Serviço de autenticação disponível."
                : `Auth respondeu HTTP ${response.status}.`,
            elapsed
        );
    } catch (error) {
        addResult("auth", "down", error.message);
    }
}

async function checkPostgrest() {
    try {
        const { response, elapsed } = await request(
            `${CONFIG.supabaseUrl}/rest/v1/`,
            { headers: supabaseHeaders() }
        );

        addResult(
            "postgrest",
            isSuccessful(response) ? "operational" : "down",
            isSuccessful(response)
                ? "API REST disponível."
                : `PostgREST respondeu HTTP ${response.status}.`,
            elapsed
        );
    } catch (error) {
        addResult("postgrest", "down", error.message);
    }
}

async function checkDatabase() {
    try {
        const { response, elapsed } = await request(
            `${CONFIG.supabaseUrl}/rest/v1/status_checks?select=id&limit=1`,
            { headers: supabaseHeaders() }
        );

        addResult(
            "database",
            isSuccessful(response) ? "operational" : "down",
            isSuccessful(response)
                ? "Consulta ao banco de dados realizada."
                : `Consulta ao banco falhou (HTTP ${response.status}).`,
            elapsed
        );
    } catch (error) {
        addResult("database", "down", error.message);
    }
}

async function checkStorage() {
    try {
        const { response, elapsed } = await request(
            `${CONFIG.supabaseUrl}/storage/v1/bucket`,
            { headers: supabaseHeaders() }
        );

        addResult(
            "storage",
            isSuccessful(response) ? "operational" : "down",
            isSuccessful(response)
                ? "API de armazenamento disponível."
                : `Storage respondeu HTTP ${response.status}.`,
            elapsed
        );
    } catch (error) {
        addResult("storage", "down", error.message);
    }
}

async function checkRealtime() {
    const wsUrl =
        CONFIG.supabaseUrl
            .replace(/^https:/, "wss:")
            .replace(/^http:/, "ws:") +
        `/realtime/v1/websocket?apikey=${encodeURIComponent(CONFIG.supabaseKey)}&vsn=2.0.0`;

    const started = Date.now();

    let socket = null;

    try {
        await new Promise((resolve, reject) => {
            socket = new WebSocket(wsUrl);

            let settled = false;

            const timeout = setTimeout(() => {
                if (settled) return;

                settled = true;
                socket.close();

                reject(
                    new Error("Tempo limite de conexão excedido.")
                );
            }, CONFIG.timeout);

            socket.addEventListener("open", () => {
                if (settled) return;

                settled = true;
                clearTimeout(timeout);

                socket.close();
                resolve();
            }, { once: true });

            socket.addEventListener("error", () => {
                if (settled) return;

                settled = true;
                clearTimeout(timeout);

                reject(
                    new Error("Não foi possível conectar ao Realtime.")
                );
            }, { once: true });
        });

        addResult(
            "realtime",
            "operational",
            "Conexão WebSocket estabelecida.",
            Date.now() - started
        );
    } catch (error) {
        if (socket && socket.readyState < WebSocket.CLOSING) {
            socket.close();
        }

        addResult("realtime", "down", error.message);
    }
}

/* =====================================================
   SUPABASE - EDGE FUNCTIONS
===================================================== */

async function checkEdgeFunctions() {
    try {
        const url =
            `${CONFIG.supabaseUrl}/functions/v1/${CONFIG.edgeFunctionName}`;

        const { response, elapsed } = await request(url, {
            method: "GET",
            headers: supabaseHeaders()
        });

        /*
         * A função status-monitor exige autenticação.
         *
         * HTTP 401 ou 403 indica que o gateway respondeu
         * e que a função está protegida por autenticação.
         *
         * HTTP 405 também indica que a rota existe,
         * mas não aceita esse método.
         */

        const reachableStatuses = [
            401,
            403,
            405
        ];

        const available =
            isSuccessful(response) ||
            reachableStatuses.includes(response.status);

        addResult(
            "edge-functions",
            available ? "operational" : "down",
            available
                ? `Gateway de Edge Functions respondeu HTTP ${response.status}.`
                : `Edge Functions respondeu HTTP ${response.status}.`,
            elapsed
        );
    } catch (error) {
        addResult(
            "edge-functions",
            "down",
            error.message
        );
    }
}

/* =====================================================
   MARCAR SUPABASE COMO INDISPONÍVEL
===================================================== */

function markSupabaseDown(error) {
    const message =
        `Projeto Supabase indisponível: ${error.message}`;

    const services = [
        "server",
        "database",
        "postgrest",
        "auth",
        "realtime",
        "storage",
        "edge-functions"
    ];

    for (const service of services) {
        addResult(service, "down", message);
    }
}

/* =====================================================
   GITHUB PAGES
===================================================== */

async function checkGitHubPages() {
    try {
        const { response, elapsed } = await request(
            CONFIG.githubPagesUrl
        );

        addResult(
            "github-pages",
            isSuccessful(response) ? "operational" : "down",
            isSuccessful(response)
                ? "Site publicado e acessível."
                : `GitHub Pages respondeu HTTP ${response.status}.`,
            elapsed
        );
    } catch (error) {
        addResult("github-pages", "down", error.message);
    }
}

/* =====================================================
   GITHUB BUILD
===================================================== */

async function checkGitHubBuild() {
    try {
        const api =
            `https://api.github.com/repos/${CONFIG.githubOwner}/${CONFIG.githubRepo}/deployments?per_page=10`;

        const { response } = await request(api, {
            headers: {
                Accept: "application/vnd.github+json"
            }
        });

        if (!response.ok) {
            throw new Error(
                `GitHub respondeu HTTP ${response.status}.`
            );
        }

        const deployments = await response.json();

        const deployment = deployments.find(item =>
            item.environment === "github-pages" ||
            item.original_environment === "github-pages"
        );

        if (!deployment) {
            addResult(
                "github-build",
                "unknown",
                "Nenhum deployment do GitHub Pages encontrado."
            );
            return;
        }

        const { response: statusResponse } = await request(
            deployment.statuses_url,
            {
                headers: {
                    Accept: "application/vnd.github+json"
                }
            }
        );

        if (!statusResponse.ok) {
            throw new Error(
                `Não foi possível consultar o deployment (HTTP ${statusResponse.status}).`
            );
        }

        const statuses = await statusResponse.json();

        if (!statuses.length) {
            addResult(
                "github-build",
                "unknown",
                "Deployment ainda sem status."
            );
            return;
        }

        statuses.sort((a, b) =>
            new Date(b.created_at) - new Date(a.created_at)
        );

        const state = statuses[0].state;

        const statusMap = {
            success: "operational",
            in_progress: "degraded",
            queued: "degraded",
            waiting: "degraded",
            pending: "degraded",
            failure: "down",
            error: "down",
            inactive: "degraded"
        };

        addResult(
            "github-build",
            statusMap[state] || "unknown",
            `Último deployment: ${state}.`
        );
    } catch (error) {
        addResult(
            "github-build",
            "unknown",
            error.message
        );
    }
}

/* =====================================================
   GITHUB ACTIONS
===================================================== */

async function checkGitHubActions() {
    try {
        const api =
            `https://api.github.com/repos/${CONFIG.githubOwner}/${CONFIG.githubRepo}/actions/runs?per_page=1`;

        const { response, elapsed } = await request(api, {
            headers: {
                Accept: "application/vnd.github+json"
            }
        });

        addResult(
            "github-actions",
            isSuccessful(response) ? "operational" : "down",
            isSuccessful(response)
                ? "API do GitHub Actions disponível."
                : `GitHub Actions respondeu HTTP ${response.status}.`,
            elapsed
        );
    } catch (error) {
        addResult("github-actions", "down", error.message);
    }
}

/* =====================================================
   DNS
===================================================== */

async function checkDNS() {
    try {
        const url =
            `https://cloudflare-dns.com/dns-query?name=${CONFIG.dnsDomain}&type=A`;

        const { response, elapsed } = await request(url, {
            headers: {
                Accept: "application/dns-json"
            }
        });

        if (!response.ok) {
            throw new Error(
                `Cloudflare DNS respondeu HTTP ${response.status}.`
            );
        }

        const data = await response.json();

        if (data.Status === 0 && data.Answer?.length) {
            addResult(
                "dns",
                "operational",
                "Resolução DNS funcionando.",
                elapsed
            );
        } else {
            addResult(
                "dns",
                "down",
                `Falha na resolução DNS. Código: ${data.Status}.`,
                elapsed
            );
        }
    } catch (error) {
        addResult("dns", "down", error.message);
    }
}

/* =====================================================
   SALVAR RESULTADOS NO SUPABASE
===================================================== */

async function saveToSupabase() {
    if (!CONFIG.supabaseServiceKey) {
        throw new Error(
            "SUPABASE_SERVICE_ROLE_KEY não configurada."
        );
    }

    const url =
        `${CONFIG.supabaseUrl}/rest/v1/status_checks`;

    const { response } = await request(url, {
        method: "POST",
        headers: {
            apikey: CONFIG.supabaseServiceKey,
            Authorization: `Bearer ${CONFIG.supabaseServiceKey}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal"
        },
        body: JSON.stringify(results)
    });

    if (!response.ok) {
        throw new Error(
            `Falha ao salvar no Supabase: HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`
        );
    }

    console.log("Resultados salvos no Supabase.");
}

/* =====================================================
   GERAR JSON DE CONTINGÊNCIA
===================================================== */

async function saveFallback(supabaseAvailable) {
    const fs = await import("node:fs/promises");

    const filePath = CONFIG.fallbackFile;

    let previous = null;

    try {
        previous = JSON.parse(
            await fs.readFile(filePath, "utf8")
        );
    } catch {
        // Arquivo ainda não existe ou não pôde ser lido.
    }

    const services = results.map(item => ({
        service_id: item.service_id,
        status: item.status,
        message: item.message,
        response_time_ms: item.response_time_ms,
        checked_at: item.checked_at
    }));

    const currentSignature = JSON.stringify({
        supabase_available: supabaseAvailable,
        services: services.map(item => [
            item.service_id,
            item.status,
            item.message
        ])
    });

    const previousSignature = JSON.stringify({
        supabase_available: previous?.supabase_available ?? null,
        services: (previous?.services || []).map(item => [
            item.service_id,
            item.status,
            item.message
        ])
    });

    if (currentSignature === previousSignature) {
        console.log(
            "Estados inalterados. Nenhuma atualização do JSON necessária."
        );
        return;
    }

    const fallback = {
        source: "github-actions",
        supabase_available: supabaseAvailable,
        updated_at: now(),
        services
    };

    await fs.writeFile(
        filePath,
        JSON.stringify(fallback, null, 2) + "\n",
        "utf8"
    );

    console.log("status-fallback.json atualizado.");
}

/* =====================================================
   EXECUÇÃO PRINCIPAL
===================================================== */

async function main() {
    console.log(
        "Iniciando monitoramento de contingência..."
    );

    let supabaseAvailable = false;

    try {
        await checkSupabaseProject();
        supabaseAvailable = true;
    } catch (error) {
        console.error(error.message);
        markSupabaseDown(error);
    }

    if (supabaseAvailable) {
        await Promise.all([
            checkAuth(),
            checkPostgrest(),
            checkDatabase(),
            checkStorage(),
            checkRealtime(),
            checkEdgeFunctions()
        ]);
    }

    await Promise.all([
        checkGitHubPages(),
        checkGitHubBuild(),
        checkGitHubActions(),
        checkDNS()
    ]);

    console.log("Resultados:");
    console.log(JSON.stringify(results, null, 2));

    if (supabaseAvailable) {
        try {
            await saveToSupabase();
        } catch (error) {
            console.error(error.message);
        }
    }

    /*
     * O JSON é atualizado tanto quando o Supabase
     * está disponível quanto quando está indisponível.
     *
     * Assim, ele também registra a recuperação.
     * Só haverá alteração no arquivo quando algum
     * estado ou a disponibilidade do Supabase mudar.
     */

    await saveFallback(supabaseAvailable);
}

main().catch(error => {
    console.error(
        "Erro fatal no backup monitor:",
        error
    );

    process.exitCode = 1;
});
