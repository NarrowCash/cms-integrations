# CastingOS CMS integrations

Documentation and sample code for integrating your CMS with the CastingOS Player API.

## Quick start

1. Get a **screen token** for a test screen from your CastingOS administrator. Keep it in your CMS configuration or enter it in the local demo.
2. Check the Player connection with `GET /api/integrations/v1/ping`. A healthy response is `204 No Content`.
3. When your CMS reaches an ad slot, call `GET /api/integrations/v1/ad-deliveries` with `Authorization: Bearer YOUR_SCREEN_TOKEN`.
4. Play the returned ads in order or play the fallback on a fallback-only response. If the response includes a filler image and duration, show it at the end of playback within the slot deadline. Post playback events only for ads with an `adDeliveryId`.

The production Player is at [player.castingads.com](https://player.castingads.com). Use the Player URL supplied by your administrator when testing against another environment.

## Run the browser demo

Serve the repository locally from its root, for example with Python 3 or Node.js.

```sh
python -m http.server 8080
# Alternatively:
npx --yes http-server . -p 8080
```

Open [the demo](http://localhost:8080/examples/browser/), paste your test screen token, and select **Play ad break**. The preview plays the ads or fallback and shows the filler image when the Player supplies one. It then displays the next item from its local CMS playlist. **Network check** tests the Player independently. To try the cache, enable **Use the media cache** and select **Prefetch assets** before playing an ad break.

The demo is written in plain JavaScript. You can reuse [the widget module](examples/browser/widget.mjs) in a browser-based CMS or translate [the playback flow](docs/playback.md) to the language and media player you use.

## Reference

- [Playback flow, caching and error handling](docs/playback.md)
- [API endpoints, response fields and cURL examples](docs/api.md)
- [Interactive Swagger](https://player.castingads.com/docs/integrations/index.html) and [OpenAPI JSON](https://player.castingads.com/openapi/integrations-v1.json)

Use a test screen for development. Keep screen tokens out of source code, URLs and logs.
