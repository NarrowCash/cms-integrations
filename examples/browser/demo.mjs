import { createWidget } from "./widget.mjs";

const form = document.querySelector("#settings");
const playerUrl = document.querySelector("#player-url");
const screenToken = document.querySelector("#screen-token");
const useCache = document.querySelector("#use-cache");
const stage = document.querySelector("#stage");
const status = document.querySelector("#status");
const diagnostics = document.querySelector("#diagnostics");
const playButton = document.querySelector("#play");
const prefetchButton = document.querySelector("#prefetch");
const pingButton = document.querySelector("#ping");
const playlist = ["Welcome", "Coming up", "Thanks for watching"];
let nextItem = 1;
let widget;

function showDiagnostic(message) {
    const entry = document.createElement("li");
    entry.textContent = message;
    diagnostics.prepend(entry);
    if (diagnostics.children.length > 15) diagnostics.lastElementChild.remove();
}

function getWidget() {
    widget ??= createWidget({
        playerUrl: playerUrl.value,
        screenToken: screenToken.value,
        useCache: useCache.checked,
        stage,
        onDiagnostic: showDiagnostic
    });
    return widget;
}

form.addEventListener("input", () => {
    widget = undefined;
    prefetchButton.disabled = !useCache.checked;
});

function playNextPlaylistItem() {
    const slide = document.createElement("div");
    slide.className = "slide";
    const label = document.createElement("p");
    label.textContent = "CMS playlist";
    const title = document.createElement("h2");
    title.textContent = playlist[nextItem++ % playlist.length];
    slide.append(label, title);
    stage.replaceChildren(slide);
}

form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!screenToken.value.trim()) {
        status.textContent = "Enter a test screen token.";
        screenToken.focus();
        return;
    }

    playButton.disabled = true;
    playerUrl.disabled = screenToken.disabled = useCache.disabled = true;
    status.textContent = "Requesting an ad break…";
    let result;
    try {
        result = await getWidget().playAdBreak();
    } catch (error) {
        result = { reason: "failed", detail: error.message };
    } finally {
        playerUrl.disabled = screenToken.disabled = useCache.disabled = false;
        playButton.disabled = false;
    }

    // This is the host integration point. Replace it with your CMS playlist callback.
    playNextPlaylistItem();
    const retry = result.retryAfterSeconds ? ` Retry in ${result.retryAfterSeconds}s.` : "";
    status.textContent = `Ad break: ${result.reason}. Showing the next CMS item.${retry}`;
    if (result.detail) showDiagnostic(result.detail);
});

pingButton.addEventListener("click", async () => {
    if (!playerUrl.reportValidity()) return;
    pingButton.disabled = true;
    try {
        await getWidget().ping();
        showDiagnostic("Network check passed (HTTP 204). A screen token is not needed for ping.");
    } catch (error) {
        showDiagnostic(`Network check failed. ${error.message}`);
    } finally {
        pingButton.disabled = false;
    }
});

prefetchButton.addEventListener("click", async () => {
    if (!playerUrl.reportValidity() || !screenToken.value.trim()) {
        showDiagnostic("Enter the Player URL and a test screen token before prefetching.");
        return;
    }

    prefetchButton.disabled = true;
    try {
        const result = await getWidget().prefetchAssets();
        if (!result.unavailable) {
            showDiagnostic(`Prefetch finished. Downloaded: ${result.downloaded}. Skipped or already cached: ${result.skipped}.`);
        }
    } catch (error) {
        showDiagnostic(error.message);
    } finally {
        prefetchButton.disabled = !useCache.checked;
    }
});
