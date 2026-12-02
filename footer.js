
"use strict";

/* ============================================================
   FLUFFY COMMUNITY - FOOTER LOADER
============================================================ */

(async function loadFooter() {

    const footerContainer = document.getElementById("site-footer");

    if (!footerContainer) {
        console.warn(
            "Fluffy Footer: elemento #site-footer não encontrado."
        );
        return;
    }

    try {

        // Descobre o caminho da pasta onde está este script.
        const currentScript = document.currentScript;

        const scriptUrl = currentScript
            ? currentScript.src
            : new URL("footer.js", document.baseURI).href;

        const baseUrl = new URL(".", scriptUrl);

        // Carrega o HTML compartilhado.
        const footerUrl = new URL("footer.html", baseUrl);

        const response = await fetch(footerUrl);

        if (!response.ok) {
            throw new Error(
                `Erro HTTP ${response.status} ao carregar footer.html`
            );
        }

        const footerHTML = await response.text();

        footerContainer.innerHTML = footerHTML;

        // Atualiza o ano automaticamente.
        const yearElement = footerContainer.querySelector(
            "#footer-year"
        );

        if (yearElement) {
            yearElement.textContent = new Date().getFullYear();
        }

    } catch (error) {

        console.error(
            "Fluffy Footer: não foi possível carregar o rodapé.",
            error
        );

        footerContainer.innerHTML = `
            <p style="
                text-align: center;
                color: #9ca8ba;
                padding: 20px;
            ">
                Não foi possível carregar o rodapé.
            </p>
        `;

    }

})();
