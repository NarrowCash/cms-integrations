# Integrate the ad break into your playlist

Treat an ad break as one item in your CMS playlist. The CMS decides when to request a break and when to advance to its own content. Use the same flow in a web widget, a native player or a CMS plugin.

## Host integration

The [browser module](../examples/browser/widget.mjs) creates one widget instance per configured screen. Reuse that instance so it remembers the retry window when the API returns `429`.

```js
import { createWidget } from "./widget.mjs";

const widget = createWidget({
    playerUrl: "https://player.castingads.com",
    screenToken: screenTokenFromCmsSettings,
    stage: document.querySelector("#ad-stage"),
    useCache: true,
    onDiagnostic: message => console.info(message)
});

// Optional. Run outside the ad slot so downloads cannot delay playback.
void widget.prefetchAssets();

// Call once when the CMS reaches an ad slot.
const result = await widget.playAdBreak();
playNextPlaylistItem(); // Replace with the equivalent call in your CMS.
```

| Result | What it means for the CMS |
| --- | --- |
| `completed` | At least one ad completed. Continue the CMS playlist. |
| `no-ad` | The Player returned no ad or fallback-only content. Continue the CMS playlist. |
| `rate-limited` | Continue the CMS playlist. Wait at least `retryAfterSeconds` before requesting another ad. |
| `failed` | The request or playback failed. Continue the CMS playlist. |

The demo uses the result of `playAdBreak()` as the single handoff to the host. If you wrap the widget in an iframe, the ready message indicates that the widget can accept a start request. Send a separate done message with the result when the CMS should advance. Playback events sent to the API are separate from the host handoff.

## Language-independent flow

```text
When the CMS reaches an ad slot:
    request ad-deliveries with a timeout and the screen token
    if rate-limited:
        remember Retry-After and return control to the CMS
    if the request fails, times out, or contains no ad:
        return control to the CMS
    for each playable ad in the returned block:
        skip the delivery if its usableUntil deadline has passed
        find its media in cache when enabled
        otherwise load assetUrl directly
        report start and progress during playback
        report completion at the end, or report error and try the next ad
    return control to the CMS when the block or slot ends
```

Use a bounded request, media startup time and slot duration. The browser example gives API requests five seconds and media six seconds to start, within the `timeSlotMs` returned by the Player. It reports video completion when the video ends and image completion when the configured display duration elapses.

## Display settings

When `hideAfterEnd` is true, hide the ad view after the last ad and hand control back to the CMS. Leave any remaining slot time to the CMS, even when `showFallbackInRemainingTime` is true. When `hideAfterEnd` is false, the widget can fill the remaining slot time with the Player-provided fallback if `showFallbackInRemainingTime` is true and fallback media is available. Send playback events only for ads with an `adDeliveryId`.

When `transparentBackground` is true and your player supports compositing, render the ad view with a transparent background so that the CMS layout can show through. When false, use a black background. If you embed the widget in an iframe, the embedded page and its player surface must both allow transparency.

The browser demo always hands control back to its local playlist after the ad break. It uses an opaque preview and leaves transparent rendering and filling the remainder of a slot with Player-provided fallback to the host integration.

## Choose a media source

| Mode | What the player does |
| --- | --- |
| Direct playback | Skip `/assets`. Request `/ad-deliveries` at the ad slot and load the returned `assetUrl`. |
| Cached playback | Request `/assets` ahead of time and download files. Look up `assetId` during playback. On a cache miss, load `assetUrl` directly. |

When using the cache, keep the source `assetUrl` with the saved file. A match on both the ID and the source URL lets you reuse the same file version. Use the full URL as the lookup key when the API omits `assetId`. Keep signed query parameters intact.

`/assets` is an optional prefetch list. `/ad-deliveries` authorizes the playback for the current slot and supplies the `adDeliveryId` for telemetry. Some providers return media only when delivering an ad. A cache miss is expected and direct playback must work independently.

The example stores media in the browser's Cache Storage, available in a secure context such as HTTPS or localhost. The media host may restrict cross-origin downloads even when it allows direct playback. On a prefetch or storage error, continue with the media already cached and direct playback. For a long-running deployment, set a storage budget and remove files that are no longer needed.

## What to do when something fails

- **Ad request fails.** Return control to the CMS. With `429`, respect `Retry-After` on the next ad opportunity.
- **Prefetch fails.** Keep the ad request and direct playback available.
- **A media item fails.** Report event `5` and try the next item within the current slot. The browser example retries the source URL first if cached media failed before starting.
- **Telemetry fails.** Keep playing. The example sends events and diagnostics in the background.
- **Fallback-only response.** The browser demo yields to its local CMS playlist. If you choose to play the Player-provided fallback in your integration, handle it as fallback content and send no proof of play for it.
