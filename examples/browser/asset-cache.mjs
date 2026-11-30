export async function openAssetCache(playerOrigin) {
    if (!globalThis.caches) return undefined;
    const cache = await caches.open("castingos-cms-v1:" + playerOrigin);

    function key(asset) {
        const url = new URL("/__castingos_cms_asset__", location.origin);
        if (asset.assetId) url.searchParams.set("id", asset.assetId);
        else url.searchParams.set("url", asset.assetUrl);
        return url.href;
    }

    async function findVersion(asset) {
        const stored = await cache.match(key(asset));
        return stored?.headers.get("X-CastingOS-Asset-URL") === encodeURIComponent(asset.assetUrl)
            ? stored : undefined;
    }

    return {
        async lookup(asset) {
            return (await findVersion(asset))?.blob();
        },
        async download(asset) {
            const source = new URL(asset.assetUrl);
            if (!["https:", "http:"].includes(source.protocol) || await findVersion(asset)) return false;

            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            try {
                // Media goes directly to its CDN. Never forward the screen token.
                const response = await fetch(source, { signal: controller.signal, credentials: "omit" });
                if (!response.ok) throw new Error("Media download failed.");
                const bytes = await response.blob();
                if (!bytes.size) throw new Error("Media download was empty.");
                const mimeType = asset.mimeType || bytes.type || "application/octet-stream";
                await cache.put(key(asset), new Response(bytes, {
                    headers: {
                        "Content-Type": mimeType,
                        "X-CastingOS-Asset-URL": encodeURIComponent(asset.assetUrl)
                    }
                }));
                return true;
            } finally {
                clearTimeout(timeout);
            }
        }
    };
}
