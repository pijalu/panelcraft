<!-- SPDX-License-Identifier: GPL-3.0-only -->

# E2E fixtures

Bytes a browser scenario needs as a *file*, not as an inline literal.

| File | What it is | Why it is here |
|---|---|---|
| `photo-32x16.jpg` | A real baseline JPEG, 32 × 16 px, solid blue, quality 80, produced once with Go's `image/jpeg` encoder | The raster cases must prove the browser draws the document's own bytes. A hand-written marker chain would only prove that the resolver read a header, so this file is genuinely decodable. It is committed as bytes because a Base64 literal gets mangled by line-based tooling and is unreadable in review. |

Regenerate with:

```go
img := image.NewRGBA(image.Rect(0, 0, 32, 16)) // fill with an opaque colour
var buf bytes.Buffer
_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}) // buf.Bytes() → photo-32x16.jpg
```

Anything larger than a fixture should be generated in the spec instead — only
payloads whose *decodability* is the point belong here.
