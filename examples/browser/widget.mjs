import { openAssetCache } from "./asset-cache.mjs";

const API_PATH = "/api/integrations/v1";
const EVENT = { completed: 0, started: 1, firstQuartile: 2, midpoint: 3, thirdQuartile: 4, error: 5 };
const QUARTILES = [[0.25, EVENT.firstQuartile], [0.50, EVENT.midpoint], [0.75, EVENT.thirdQuartile]];
const IMAGE = 1;
const VIDEO = 2;

function retryAfterSeconds(value) {
    if (value === null) return 1;
    const seconds = value.trim() === "" ? NaN : Number(value);
    const wait = Number.isFinite(seconds) ? seconds : (Date.parse(value) - Date.now()) / 1000;
    return Math.max(1, Number.isFinite(wait) ? Math.ceil(wait) : 1);
}

export function createWidget({ playerUrl, screenToken, stage, useCache = false, onDiagnostic = () => {} }) {
    const origin = new URL(playerUrl).origin;
    const token = String(screenToken ?? "").trim();
    let nextRequestAt = 0;
    let currentBreak;
    let telemetry = Promise.resolve();
    let cache;

    async function request(path, { body, json = false, anonymous = false } = {}) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        const headers = { Accept: "application/json, application/problem+json" };
        if (!anonymous) {
            if (!token) {
                clearTimeout(timeout);
                throw new Error("Enter a screen token first.");
            }
            headers.Authorization = `Bearer ${token}`;
        }
        if (body) headers["Content-Type"] = "application/json";

        try {
            const response = await fetch(origin + API_PATH + path, {
                method: body ? "POST" : "GET",
                headers,
                body: body ? JSON.stringify(body) : undefined,
                signal: controller.signal,
                credentials: "omit",
                cache: "no-store"
            });
            if (!response.ok) {
                const error = new Error(`${path} returned HTTP ${response.status}`);
                error.status = response.status;
                if (response.status === 429) {
                    error.retryAfterSeconds = retryAfterSeconds(response.headers.get("Retry-After"));
                }
                throw error;
            }
            return json ? await response.json() : undefined;
        } catch (error) {
            if (controller.signal.aborted) throw new Error(`${path} timed out.`);
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }

    function sendLater(path, body) {
        // Keep event order without making the current slot wait for telemetry.
        telemetry = telemetry.then(() => request(path, { body })).catch(error => {
            onDiagnostic(error.message);
        });
    }

    function logWarning(message) {
        onDiagnostic(message);
        sendLater("/logs", { severity: 1, message, timeStamp: new Date().toISOString() });
    }

    function getCache() {
        if (!cache) cache = openAssetCache(origin);
        return cache;
    }

    async function findCachedMedia(item) {
        let timer;
        try {
            return await Promise.race([
                getCache().then(assets => assets?.lookup(item)),
                new Promise(resolve => { timer = setTimeout(resolve, 250); })
            ]);
        } catch {
            // A browser storage error is a cache miss for playback.
            return undefined;
        } finally {
            clearTimeout(timer);
        }
    }

    async function prefetchAssets() {
        if (!useCache) return { downloaded: 0, skipped: 0 };
        try {
            const assets = await getCache();
            if (!assets) throw new Error("Browser Cache Storage is unavailable.");
            const payload = await request("/assets", { json: true });
            let downloaded = 0;
            let skipped = 0;
            for (const asset of payload.assets) {
                try {
                    if (await assets.download(asset)) downloaded++;
                    else skipped++;
                } catch {
                    skipped++;
                }
            }
            return { downloaded, skipped };
        } catch (error) {
            onDiagnostic(`Asset prefetch unavailable. Direct playback is still available. ${error.message}`);
            return { downloaded: 0, skipped: 0, unavailable: true };
        }
    }

    function canPlay(item) {
        if (!item?.adDeliveryId || !item.assetUrl || ![IMAGE, VIDEO].includes(item.assetType)) return false;
        try {
            const url = new URL(item.assetUrl);
            const limit = Date.parse(item.usableUntil || item.leaseExpiry);
            return ["https:", "http:"].includes(url.protocol) && (!Number.isFinite(limit) || limit > Date.now());
        } catch {
            return false;
        }
    }

    async function runBreak() {
        const wait = nextRequestAt - Date.now();
        if (wait > 0) return { reason: "rate-limited", retryAfterSeconds: Math.ceil(wait / 1000) };

        let block;
        try {
            block = await request("/ad-deliveries", { json: true });
        } catch (error) {
            onDiagnostic(error.message);
            if (error.status === 429) {
                nextRequestAt = Date.now() + error.retryAfterSeconds * 1000;
                return { reason: "rate-limited", retryAfterSeconds: error.retryAfterSeconds };
            }
            return { reason: "failed", detail: error.message };
        }

        if (block?.response === 30) return { reason: "no-ad" };
        if (block?.response !== 20 && (block?.response !== 10 || !Array.isArray(block.ads))) {
            return { reason: "failed", detail: "Unexpected ad delivery response." };
        }

        const slotMs = Number(block.timeSlotMs);
        const deadline = performance.now() + (Number.isFinite(slotMs) && slotMs > 0 ? slotMs : 15000);
        async function playFiller() {
            if (performance.now() >= deadline) return;
            if (block.hideAfterEnd || !block.fillerAssetUrl || !(block.fillerAssetLengthMs > 0)) return;
            const played = await playMedia(stage, { assetType: IMAGE, lengthMs: block.fillerAssetLengthMs },
                block.fillerAssetUrl, deadline);
            if (!played) onDiagnostic("The filler image could not be displayed.");
        }

        if (block.response === 20) {
            if (!block.fallbackAssetUrl || ![IMAGE, VIDEO].includes(block.fallbackAssetType)) return { reason: "no-ad" };
            const fallbackDeadline = block.fallbackAssetLengthMs > 0
                ? Math.min(deadline, performance.now() + block.fallbackAssetLengthMs)
                : deadline;
            const finished = await playMedia(stage,
                { assetType: block.fallbackAssetType, lengthMs: block.fallbackAssetLengthMs },
                block.fallbackAssetUrl, fallbackDeadline);
            if (!finished) return { reason: "failed", detail: "The fallback could not be played." };
            if (block.fallbackAssetType === VIDEO) await playFiller();
            return { reason: "fallback" };
        }

        let played = 0;
        for (const item of block.ads) {
            if (performance.now() >= deadline) break;
            if (!canPlay(item)) continue;

            const seen = new Set();
            const emit = event => {
                if (seen.has(event)) return;
                seen.add(event);
                sendLater("/playback-events", { adDeliveryId: item.adDeliveryId, event });
            };

            let localUrl;
            try {
                if (useCache) {
                    const blob = await findCachedMedia(item);
                    if (blob) localUrl = URL.createObjectURL(blob);
                }

                onDiagnostic(localUrl ? "Playing from cache." : "Playing from the asset URL.");
                let finished = await playMedia(stage, item, localUrl ?? item.assetUrl, deadline, emit);
                if (!finished && localUrl && !seen.has(EVENT.started) && performance.now() < deadline && canPlay(item)) {
                    onDiagnostic("Cached media failed before playback. Trying the asset URL.");
                    finished = await playMedia(stage, item, item.assetUrl, deadline, emit);
                }
                if (finished) played++;
                else {
                    emit(EVENT.error);
                    logWarning("An ad could not finish. Trying the next item in the ad break.");
                }
            } finally {
                if (localUrl) URL.revokeObjectURL(localUrl);
            }
        }

        if (played) await playFiller();
        return played ? { reason: "completed", played } : { reason: "failed", detail: "No ad could be played." };
    }

    return {
        ping: () => request("/ping", { anonymous: true }),
        prefetchAssets,
        playAdBreak() {
            if (!currentBreak) {
                currentBreak = runBreak().catch(error => ({ reason: "failed", detail: error.message })).finally(() => {
                    currentBreak = undefined;
                });
            }
            return currentBreak;
        }
    };
}

function playMedia(stage, item, source, deadline, emit) {
    const remainingMs = deadline - performance.now();
    if (remainingMs <= 0) return Promise.resolve(false);

    return new Promise(resolve => {
        const video = item.assetType === VIDEO;
        const media = document.createElement(video ? "video" : "img");
        const listeners = new AbortController();
        const timers = [];
        let started = false;
        let finished = false;
        let startupTimer;
        const listen = (type, fn) => media.addEventListener(type, fn, { signal: listeners.signal });

        function finish(completed) {
            if (finished) return;
            finished = true;
            listeners.abort();
            timers.forEach(clearTimeout);
            if (completed) emit?.(EVENT.completed);
            if (video) {
                media.pause();
                media.removeAttribute("src");
                media.load();
            }
            media.remove();
            resolve(completed);
        }

        function start() {
            if (started) return;
            started = true;
            clearTimeout(startupTimer);
            emit?.(EVENT.started);
        }

        function progress(ratio) {
            for (const [threshold, event] of QUARTILES) {
                if (ratio >= threshold) emit?.(event);
            }
        }

        listen("error", () => finish(false));
        if (video) {
            media.muted = true;
            media.playsInline = true;
            media.preload = "auto";
            listen("playing", start);
            listen("timeupdate", () => {
                if (started && Number.isFinite(media.duration) && media.duration > 0) {
                    progress(media.currentTime / media.duration);
                }
            });
            listen("ended", () => {
                if (started) progress(1);
                finish(started);
            });
        } else {
            media.alt = "";
            listen("load", () => {
                start();
                const requestedDuration = Number(item.lengthMs) > 0 ? Number(item.lengthMs) : 5000;
                const duration = emit ? requestedDuration : Math.min(requestedDuration, Math.max(0, deadline - performance.now()));
                if (emit) {
                    for (const [ratio, event] of QUARTILES) {
                        timers.push(setTimeout(() => emit(event), duration * ratio));
                    }
                }
                timers.push(setTimeout(() => finish(true), duration));
            });
        }

        startupTimer = setTimeout(() => finish(false), Math.min(6000, remainingMs));
        timers.push(startupTimer, setTimeout(() => finish(!emit && started), remainingMs + (emit ? 100 : 0)));
        stage.replaceChildren(media);
        media.src = source;
        if (video) media.play().catch(() => finish(false));
    });
}
