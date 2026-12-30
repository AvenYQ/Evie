/* oxlint-disable react/no-unstable-nested-components -- These callbacks return overlays, and are invoked as render functions. */
import { useMessages, msg, T, useGT, plural, part } from "gt-react";
import { useEffectEvent, useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  FileSurfaceAction,
  FileSurfaceLoading,
  FILE_SURFACE_SUBHEADER_CLASS,
  selectRenderedContentOnSelectAll,
} from "../fileSurfaceChrome";
import { OfficePages, type PaintPage } from "./OfficePages";
import { createWorkerClient } from "./worker-rpc";
import type { SlideMethods, SlideSummary } from "./slide-protocol";
import { rasterize } from "./vector-pictures";
import { useOwnerPixelRatio } from "~/lib/pixelRatio";
import {
  officePageMetrics,
  useVisualAnnotationSurface,
  VisualAnnotationFloatingBar,
  VisualAnnotationPageOverlay,
  VisualAnnotationToggleButton,
} from "~/weft/visualAnnotation";

type Opened = {
  slides: readonly SlideSummary[];
  paint: PaintPage;
  paintForExport: PaintPage;
};
export default function Presentation(props: {
  bytes: ArrayBuffer;
  onDetails: (text: string) => void;
  onError: (cause: unknown) => void;
}) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const { onError, bytes: source, onDetails } = props;
  const gt = useGT();
  const pixelRatio = useOwnerPixelRatio();
  const [opened, setOpened] = useState<Opened>();
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const scroll = useRef<((index: number, y?: number) => void) | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const slideCanvasesRef = useRef(new Map<number, HTMLCanvasElement>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open and paint slides through a worker whose requests and lifetime belong to this presentation.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL("./presentation.worker.ts", import.meta.url), {
      type: "module",
    });
    const engine = createWorkerClient<SlideMethods>(worker);
    const fail = (cause: unknown) => {
      if (!controller.signal.aborted) onError(cause);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    const paintWithKey = async (
      keyPrefix: string,
      index: number,
      canvas: HTMLCanvasElement,
      scale: number,
      pixelRatio: number,
      signal: AbortSignal,
      again = false,
    ): Promise<void> => {
      const result = await engine.call(
        "paint",
        { index, density: pixelRatio * scale },
        { key: `${keyPrefix}:${index}`, signal },
      );
      if (signal.aborted || result.kind === "cancelled") {
        if (result.kind === "painted") result.bitmap.close();
        return;
      }
      if (keyPrefix === "slide") {
        setFailed((previous) => ({ ...previous, [index]: result.kind === "failed" }));
      }
      if (result.kind === "failed") return;
      const context = canvas.getContext("bitmaprenderer");
      if (!context) {
        result.bitmap.close();
        throw new Error(readMessages()(msg("This browser cannot draw slides.")));
      }
      canvas.width = result.bitmap.width;
      canvas.height = result.bitmap.height;
      context.transferFromImageBitmap(result.bitmap);
      if (again || !result.vectors.length) return;
      const bitmaps = await Promise.all(result.vectors.map(rasterize));
      if (signal.aborted) {
        bitmaps.forEach((value) => value.bitmap?.close());
        return;
      }
      await engine.call("vectors", bitmaps, {
        transfer: bitmaps.flatMap((value) => (value.bitmap ? [value.bitmap] : [])),
        signal,
      });
      if (!signal.aborted)
        await paintWithKey(keyPrefix, index, canvas, scale, pixelRatio, signal, true);
    };
    const paint: PaintPage = (index, canvas, scale, pixelRatio, signal) =>
      paintWithKey("slide", index, canvas, scale, pixelRatio, signal);
    const paintForExport: PaintPage = (index, canvas, scale, pixelRatio, signal) =>
      paintWithKey("export-slide", index, canvas, scale, pixelRatio, signal);
    const bytes = source.slice(0);
    void engine
      .call("open", { bytes }, { transfer: [bytes], signal: controller.signal })
      .then((slides) => {
        if (slides.length === 0 || slides.length > 500)
          throw new Error(
            readMessages()(msg("Preview limited to presentations with 1 to 500 slides.")),
          );
        setOpened({ slides, paint, paintForExport });
        onDetails(
          readMessages()(
            msg`${plural(
              { count: slides.length },
              {
                one: part`${{ count: slides.length }} slide`,
                other: part`${{ count: slides.length }} slides`,
              },
            )}`,
          ),
        );
      })
      .catch(fail);
    return () => {
      controller.abort();
      engine.close();
    };
  }, [source, onDetails, onError]);
  const select = (index: number) => {
    setPage(index);
    scroll.current?.(index);
  };
  const annotationSurface = useVisualAnnotationSurface({
    documentKind: "pptx",
    totalPages: opened?.slides.length ?? 0,
    currentPage: page,
    onJumpToPage: select,
    containerRef,
    getPageMetrics: (index) => {
      const slide = opened?.slides[index];
      return officePageMetrics(index, slide?.width ?? 1280, slide?.height ?? 720);
    },
    capturePage: async (index, signal) => {
      const live = slideCanvasesRef.current.get(index);
      if (live && live.width > 0 && live.height > 0) return live;
      if (!opened) return null;
      const slide = opened.slides[index];
      if (!slide) return null;
      const offscreen = document.createElement("canvas");
      const scale = Math.min(2, 1600 / Math.max(1, slide.width));
      await opened.paintForExport(index, offscreen, scale, pixelRatio, signal);
      return offscreen.width > 0 && offscreen.height > 0 ? offscreen : null;
    },
  });
  if (!opened) return <FileSurfaceLoading />;
  return (
    <div ref={containerRef} className="relative flex min-h-0 flex-1 flex-col">
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <FileSurfaceAction
          label={gt`Previous slide`}
          disabled={page === 0}
          onPress={() => select(page - 1)}
        >
          <ChevronLeftIcon className="size-3.5" />
        </FileSurfaceAction>
        <span className="flex-1 text-center text-xs tabular-nums" aria-live="polite">
          {gt`Slide ${{ page: String(page + 1) }} of ${{ count: String(opened.slides.length) }}`}
        </span>
        <FileSurfaceAction
          label={gt`Next slide`}
          disabled={page + 1 === opened.slides.length}
          onPress={() => select(page + 1)}
        >
          <ChevronRightIcon className="size-3.5" />
        </FileSurfaceAction>
        <VisualAnnotationToggleButton surface={annotationSurface} />
      </div>
      <div
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col outline-none"
        onKeyDown={selectRenderedContentOnSelectAll}
      >
        <OfficePages
          pages={opened.slides}
          paint={opened.paint}
          kind="slide"
          scrollRef={scroll}
          onPageChange={setPage}
          onCanvasMount={(index, canvas) => {
            if (canvas) slideCanvasesRef.current.set(index, canvas);
            else slideCanvasesRef.current.delete(index);
          }}
          onError={onError}
          overlay={(index) => (
            <>
              {opened.slides[index]?.hidden ? (
                <div className="pointer-events-none absolute inset-0 bg-white/50" />
              ) : null}
              {failed[index] ? (
                <p
                  role="status"
                  className="absolute inset-0 flex items-center justify-center bg-background/80 p-4 text-xs text-foreground"
                >
                  <T>This slide could not be drawn.</T>
                </p>
              ) : null}
              <VisualAnnotationPageOverlay
                surface={annotationSurface}
                pageIndex={index}
                onCaptureSnapshot={() =>
                  annotationSurface?.cachePageSnapshot(
                    index,
                    slideCanvasesRef.current.get(index) ?? null,
                  )
                }
              />
            </>
          )}
          footer={(index) => {
            const slide = opened.slides[index];
            return slide?.notes || slide?.hidden ? (
              <div className="space-y-1 text-xs text-muted-foreground">
                {slide.hidden ? (
                  <p>
                    <T>Hidden slide</T>
                  </p>
                ) : null}
                {slide.notes ? (
                  <p
                    role="note"
                    aria-label={gt`Speaker notes`}
                    className="select-text whitespace-pre-wrap break-words"
                  >
                    {slide.notes}
                  </p>
                ) : null}
              </div>
            ) : null;
          }}
        />
      </div>
      <VisualAnnotationFloatingBar surface={annotationSurface} />
    </div>
  );
}
