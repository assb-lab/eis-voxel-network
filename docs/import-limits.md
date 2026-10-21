# Project and image import limits

The browser accepts up to 64 pressure tabs per project, 2,048 measured points per
spectrum, 16,384 measured points across the project, and 1–500 fit iterations.
Project imports and interactive spectrum imports use the same limits. Adding or
duplicating tabs/processes cannot exceed them. Oversized imports are rejected;
data are not silently truncated.

Underlays must be embedded `data:image/...` URLs (PNG, JPEG, GIF, WebP, or SVG).
HTTP(S), relative, `file:`, and `blob:` URLs in shared project files are rejected
before they can reach an image element. Autosaved projects use the same validation;
unreadable autosaves retain the existing backup/recovery behavior. Ordinary
embedded images and their transforms remain supported.

Image uploads are limited to 64 MiB. Before decoding TIFF pixels or allocating
canvases, the first page's IFD dimensions must be positive integers, at most
16,384 pixels per edge and 16 million pixels in total. Tiles use the same limits;
decoded raw buffers are capped at 128 MiB. Supported images are still reduced to
at most 1,600 pixels per edge when saved as underlays. SVG stays as vector data.

CSV export prefixes formula-like text with an apostrophe before CSV quoting.
Labels beginning with `=`, `+`, `-`, or `@` (including leading whitespace/control
characters) are exported as literal text. Signed numeric measurements are preserved.
