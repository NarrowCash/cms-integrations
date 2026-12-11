# CastingOS Player API reference

All paths below are relative to `/api/integrations/v1` on your Player host. Use an HTTPS Player URL in production. All endpoints except `/ping` require `Authorization: Bearer YOUR_SCREEN_TOKEN`. For POST requests send `Content-Type: application/json`. The JSON field names use camelCase.

| Method and path | Success | Purpose |
| --- | --- | --- |
| `GET /ping` or `HEAD /ping` | `204` with an empty body | Check if the Player is reachable. |
| `GET /assets` | `200` with an `assets` array | List available media for optional prefetch. |
| `GET /ad-deliveries` | `200` with an ad block | Choose what to play now. |
| `POST /playback-events` | `200` with an empty body | Report playback of a specific ad delivery. |
| `POST /logs` | `200` with an empty body | Send a diagnostic message. |

See [Swagger](https://player.castingads.com/docs/integrations/index.html) for the schemas and status codes.

## Assets and ad deliveries

The prefetch response contains entries like this:

```json
{
  "assets": [
    {
      "assetId": "example-asset-id",
      "assetUrl": "https://media.example.com/ad.mp4",
      "mimeType": "video/mp4"
    }
  ]
}
```

The ad-delivery response includes the playback state, slot duration, display settings and scheduled items:

```json
{
  "response": 10,
  "timeSlotMs": 15000,
  "width": 1920,
  "height": 1080,
  "hideAfterEnd": false,
  "transparentBackground": true,
  "showFallbackInRemainingTime": true,
  "fallbackAssetUrl": "https://media.example.com/fallback.jpg",
  "fallbackAssetType": 1,
  "fallbackAssetLengthMs": 15000,
  "fillerAssetUrl": "https://media.example.com/filler.jpg",
  "fillerAssetLengthMs": 5000,
  "ads": [
    {
      "adDeliveryId": "example-delivery-id",
      "assetId": "example-asset-id",
      "assetUrl": "https://media.example.com/ad.mp4",
      "assetType": 2,
      "lengthMs": 10000,
      "usableUntil": "2027-01-15T12:00:00Z",
      "leaseExpiry": "2027-01-15T12:05:00Z"
    }
  ]
}
```

- `response: 10` means ads are available. Play the items in `ads` in the returned order.
- `response: 20` means fallback-only. Play `fallbackAssetUrl` using `fallbackAssetType` and `fallbackAssetLengthMs`. The server chooses one fallback for the screen orientation.
- `response: 30` means there is nothing to play. The CMS can advance immediately.
- `assetType` is `1` for an image and `2` for a video. Use `lengthMs` as the image display duration. Use the media element's playback position for video progress.
- `assetId` is optional in both responses. Use it to find cached media and check the source URL against the cached version. `adDeliveryId` identifies a specific authorized playback and belongs in playback events.
- Skip a delivery if its UTC `usableUntil` deadline has passed, even if the media is already cached. `leaseExpiry` is the provider's lease expiry time. Request a fresh delivery at the next ad opportunity.
- `width` and `height` give the configured screen dimensions in pixels.
- When `hideAfterEnd` is true, hide the ad view after playback and return control to the CMS. `showFallbackInRemainingTime` describes whether the screen allows filling.
- When both `fillerAssetUrl` and `fillerAssetLengthMs` are present, display that image after the ads or after a short fallback video. The server sends both fields only when filling is allowed, an image is available and at least five seconds remain. Use the supplied duration within the slot deadline. The server can use a configured filler, a fallback image or the ScreenShare default image.
- `transparentBackground` asks the widget to use a transparent background so CMS content behind it stays visible. When false, use a black background.

## Playback events

Send `{ "adDeliveryId": "YOUR_DELIVERY_ID", "event": 1 }` when the media starts, then send each subsequent event separately.

| Event | Value |
| --- | --- |
| Started | `1` |
| 25% | `2` |
| 50% | `3` |
| 75% | `4` |
| Completed | `0` |
| Playback error | `5` |

Always send the numeric `event` explicitly. When omitted, the API interprets it as completed. Report events when the corresponding milestone occurs and skip reporting for fallback, filler and ordinary CMS content.

For logs, send a numeric `severity` of `0` (info), `1` (warning), or `2` (error), along with a `message` and an ISO 8601 `timeStamp`. `stackTrace` is optional. The API records the source as Player client automatically. Keep tokens and other credentials out of messages.

## Errors and rate limits

Errors use Problem Details (`application/problem+json`). Use the HTTP status to decide what to do. Read `detail` or `title` for diagnostics when available. A `401` or `403` means you should check the screen token and the screen's permissions. A `404` on a screen-specific route can indicate the screen was not found. With `429`, respect the `Retry-After` header. A connection failure or `5xx` during an ad slot should return control to the CMS playlist.

## cURL examples

Run the following in Bash, such as Git Bash on Windows. Enter a test screen token when prompted and replace `YOUR_DELIVERY_ID` with an ID from `/ad-deliveries` after actually starting that ad.

```bash
API=https://player.castingads.com/api/integrations/v1
read -r -s -p "Test screen token: " SCREEN_TOKEN
printf '\n'

# 204. Public network check.
curl -i --max-time 10 "$API/ping"

# 200 with the optional media prefetch list.
curl -i --max-time 10 -H "Authorization: Bearer $SCREEN_TOKEN" "$API/assets"

# 200 with the ad block for this slot.
curl -i --max-time 10 -H "Authorization: Bearer $SCREEN_TOKEN" "$API/ad-deliveries"

# 200. Send only for an ad that actually started on the test screen.
curl -i --max-time 10 -H "Authorization: Bearer $SCREEN_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"adDeliveryId":"YOUR_DELIVERY_ID","event":1}' "$API/playback-events"

# 200. Send a diagnostic with the current UTC timestamp.
curl -i --max-time 10 -H "Authorization: Bearer $SCREEN_TOKEN" \
  -H "Content-Type: application/json" \
  --data "$(printf '{"severity":0,"message":"CMS quickstart test","timeStamp":"%s"}' "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" "$API/logs"

unset SCREEN_TOKEN
```
