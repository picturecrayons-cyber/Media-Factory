# Asset mapping (2026-12-19 audit)
| Kind | Aspect | Min | Used where |
|---|---|---|---|
| poster_vertical | 2:3 | 1000×1500 | Cards |
| poster_horizontal | 16:9 | 1280×720 | Wide poster (text OK) |
| backdrop_horizontal | 16:9 clean, NO text | 1920×1080 | Loop hero/modal |
| thumbnail | 16:9 | 640×360 | Rows |
Rules: upload validates aspect (block) + resolution (warn); featured-poster
variant=vertical|horizontal|backdrop serves only its kind; no poster-as-backdrop.
Derivatives (right-sized, ≤3MB): poster 480×720, backdrop 1600×900, thumb 640×360 —
upload right-sized files; originals served only if no derivative exists.
Existing 3 films have NO clean backdrop yet: owner/Super Admin uploads one per
film in Bridge title workspace; until then Loop shows poster contained + blur.
