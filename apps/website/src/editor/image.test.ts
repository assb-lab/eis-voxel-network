import { afterEach, expect, test, vi } from "vite-plus/test";
import UTIF from "utif";
import { loadImage, loadImageFile } from "./image.ts";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test.each(["https://example.invalid/a.png", "http://127.0.0.1:9876/a", "/a.png"])(
  "image loader rejects URL before assigning img.src: %s",
  async (src) => {
    const assigned = vi.fn();
    vi.stubGlobal(
      "Image",
      class {
        onerror: () => void = () => {};
        set src(value: string) {
          assigned(value);
          queueMicrotask(() => this.onerror());
        }
      },
    );
    await expect(loadImage(src)).rejects.toThrow("embedded image");
    expect(assigned).not.toHaveBeenCalled();
  },
);
test.each([
  [100000, 100000],
  [0, 10],
  [NaN, 10],
  [20000, 1],
])(
  "TIFF dimensions %j are checked before pixel decoding or canvas allocation",
  async (width, height) => {
    const ifd = { t256: [width], t257: [height] };
    vi.spyOn(UTIF, "decode").mockReturnValue([
      ifd as unknown as ReturnType<typeof UTIF.decode>[number],
    ]);
    const decode = vi.spyOn(UTIF, "decodeImage").mockImplementation(() => {
      throw new Error("pixel decode reached");
    });
    const canvas = vi.fn();
    vi.stubGlobal("document", { createElement: canvas });
    await expect(
      loadImageFile(new File([new Uint8Array(8)], "large.tif", { type: "image/tiff" })),
    ).rejects.toThrow("TIFF dimensions");
    expect(decode).not.toHaveBeenCalled();
    expect(canvas).not.toHaveBeenCalled();
  },
);

/** A real uncompressed 2×2 grayscale TIFF; only the browser canvas is stubbed. */
function grayTiff(width = 2, height = 2): ArrayBuffer {
  const tags = [
    [256, width],
    [257, height],
    [258, 8],
    [259, 1],
    [262, 1],
    [273, 122],
    [277, 1],
    [278, height],
    [279, 4],
  ];
  const buffer = new ArrayBuffer(126),
    view = new DataView(buffer);
  view.setUint16(0, 0x4949);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, tags.length, true);
  tags.forEach(([tag, value], i) => {
    const offset = 10 + 12 * i;
    view.setUint16(offset, tag, true);
    view.setUint16(offset + 2, 4, true);
    view.setUint32(offset + 4, 1, true);
    view.setUint32(offset + 8, value, true);
  });
  new Uint8Array(buffer, 122).set([0, 85, 170, 255]);
  return buffer;
}

test("ordinary TIFF still decodes and is converted to an embedded PNG", async () => {
  const put = vi.fn(),
    draw = vi.fn();
  vi.stubGlobal(
    "ImageData",
    class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    },
  );
  const canvas = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ putImageData: put, drawImage: draw }),
    toDataURL: () => "data:image/png;base64,aW1hZ2U=",
  });
  vi.stubGlobal("document", { createElement: vi.fn(canvas) });
  const decode = vi.spyOn(UTIF, "decodeImage");
  expect(await loadImageFile(new File([grayTiff()], "small.tiff", { type: "image/tiff" }))).toBe(
    "data:image/png;base64,aW1hZ2U=",
  );
  expect(decode).toHaveBeenCalledOnce();
  expect(put.mock.calls[0][0].data).toEqual(
    new Uint8ClampedArray([0, 0, 0, 255, 85, 85, 85, 255, 170, 170, 170, 255, 255, 255, 255, 255]),
  );
  expect(draw).toHaveBeenCalledOnce();
});

test("a real oversized TIFF header is rejected before decoding", async () => {
  const decode = vi.spyOn(UTIF, "decodeImage");
  await expect(loadImageFile(new File([grayTiff(100000, 100000)], "large.tif"))).rejects.toThrow(
    "TIFF dimensions",
  );
  expect(decode).not.toHaveBeenCalled();
});
