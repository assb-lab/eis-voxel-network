/** Only self-contained image URLs may be persisted or passed to Image.src. */
export function isEmbeddedImage(src: unknown): src is string {
  return (
    typeof src === "string" &&
    /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)(?:;charset=[\w-]+)?(?:;base64)?,[\s\S]+$/i.test(
      src,
    )
  );
}
