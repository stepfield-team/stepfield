import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Input,
} from "@stepfield/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@stepfield/ui/popover";
import { Check, ChevronDown, Folder, Folders, Search, X } from "lucide-react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";

type Project = { id: string; name: string; slug: string; repoFullName?: string | null };
type ProjectPickerProps = {
  projects: readonly Project[];
  projectId: string | null;
  onProjectChange: (id: string | null) => void;
};

const ProjectPicker = memo(function ProjectPicker({
  projects,
  projectId,
  onProjectChange,
}: ProjectPickerProps) {
  const [open, setOpen] = useState<"sheet" | "menu" | null>(null);
  const [search, setSearch] = useState("");
  const sheet = useRef<HTMLDivElement>(null);
  const dragStart = useRef(0);
  const project = projects.find((item) => item.id === projectId);
  const label = project?.name ?? "All projects";
  const query = search.trim().toLowerCase();
  const options = [
    { id: null, name: "All projects", slug: "", repoFullName: null },
    ...projects,
  ].filter((item) =>
    [item.name, item.slug, item.repoFullName].some((text) => text?.toLowerCase().includes(query)),
  );

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 40rem)");
    const close = () => setOpen(null);
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, [open]);

  // On mobile the keyboard can resize only the visual viewport.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (open !== "sheet" || !viewport) return;
    function fit() {
      if (!sheet.current || !viewport) return;
      sheet.current.style.bottom = `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`;
      sheet.current.style.maxHeight = `${Math.min(window.innerHeight * 0.8, viewport.height - 12)}px`;
    }
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
    };
  }, [open]);

  function changeOpen(next: typeof open) {
    if (next) setSearch("");
    setOpen(next);
  }

  function rows(mobile: boolean) {
    return options.map((item) => {
      const selected = item.id === (project?.id ?? null);
      const Icon = item.id ? Folder : Folders;
      return (
        <Button
          key={item.id ?? "all"}
          variant="ghost"
          size="sm"
          aria-pressed={selected}
          onClick={() => {
            onProjectChange(item.id);
            setOpen(null);
          }}
          className={`w-full justify-start text-left text-foreground ${
            mobile ? "h-auto min-h-14 gap-3 rounded-none px-4 py-3 text-sm" : "rounded-lg px-2"
          }`}
        >
          {mobile && <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{item.name}</span>
            {mobile && (
              <span className="mt-0.5 block truncate text-[13px]/5 font-normal text-muted-foreground">
                {item.id ? item.repoFullName || item.slug : "Across this workspace"}
              </span>
            )}
          </span>
          {selected && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
        </Button>
      );
    });
  }

  const trigger = (
    <>
      <Folder className="size-3.5 shrink-0" strokeWidth={1.7} aria-hidden />
      <span className="truncate">{label}</span>
      <ChevronDown className="size-3 shrink-0" aria-hidden />
    </>
  );

  return (
    <>
      <Popover open={open === "menu"} onOpenChange={(next) => changeOpen(next ? "menu" : null)}>
        <PopoverTrigger asChild>
          <Button
            size="xs"
            variant="secondary"
            pill
            aria-label="Select project context"
            className="hidden min-w-0 max-w-60 shrink bg-sf-elevated px-2.5 text-muted-foreground hover:text-foreground sm:inline-flex"
          >
            {trigger}
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-56 p-1.5">
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Project</p>
          <div className="mt-0.5 max-h-52 space-y-0.5 overflow-y-auto">{rows(false)}</div>
        </PopoverContent>
      </Popover>

      <Dialog open={open === "sheet"} onOpenChange={(next) => changeOpen(next ? "sheet" : null)}>
        <DialogTrigger asChild>
          <Button
            size="sm"
            variant="secondary"
            pill
            aria-label="Select project context"
            className="min-w-0 shrink gap-1.5 bg-sf-elevated px-3 text-[13px] text-muted-foreground sm:hidden"
          >
            {trigger}
          </Button>
        </DialogTrigger>
        <DialogContent
          ref={sheet}
          showClose={false}
          className="sf-project-sheet top-auto bottom-0 left-0 flex max-h-[80dvh] w-full max-w-none translate-none flex-col rounded-t-3xl rounded-b-none border-0 px-4 pt-0 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        >
          <div
            aria-hidden
            className="flex h-9 shrink-0 touch-none items-center justify-center"
            onPointerDown={(event) => {
              dragStart.current = event.clientY;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId) || !sheet.current) return;
              sheet.current.style.transform = `translateY(${Math.max(0, event.clientY - dragStart.current)}px)`;
            }}
            onPointerUp={(event) => {
              if (event.clientY - dragStart.current > 56) setOpen(null);
              else if (sheet.current) sheet.current.style.transform = "";
            }}
            onPointerCancel={() => {
              if (sheet.current) sheet.current.style.transform = "";
            }}
          >
            <span className="h-1 w-8 rounded-full bg-muted-foreground/70" />
          </div>
          <div className="relative mb-4 shrink-0 px-12 text-center">
            <DialogTitle className="font-semibold">Project</DialogTitle>
            <DialogDescription className="truncate">{label}</DialogDescription>
            <DialogClose asChild>
              <Button
                size="icon"
                variant="secondary"
                pill
                aria-label="Close project picker"
                className="absolute top-1/2 right-0 size-9 -translate-y-1/2 bg-sf-elevated"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </DialogClose>
          </div>
          <div className="relative shrink-0">
            <Search
              className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              pill
              aria-label="Search projects"
              placeholder="Search projects"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-11 pl-10 text-base placeholder:text-muted-foreground"
            />
          </div>
          <div className="mt-4 min-h-0 overflow-y-auto overscroll-contain rounded-2xl bg-sf-elevated">
            <div className="divide-y divide-sf-line">
              {options.length ? (
                rows(true)
              ) : (
                <p role="status" className="px-4 py-5 text-center text-sm text-muted-foreground">
                  No matching projects
                </p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
});

export function ChatTextarea({
  ref,
  value,
  ...props
}: ComponentProps<"textarea"> & {
  ref: RefObject<HTMLTextAreaElement | null>;
  value: string;
}) {
  // Native field sizing also follows width changes and font loading.
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input || CSS.supports("field-sizing", "content")) return;
    function fit() {
      if (!input) return;
      input.style.overflowY = "hidden";
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
      if (value && input.scrollHeight > input.clientHeight) input.style.overflowY = "auto";
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(input.parentElement ?? input);
    return () => observer.disconnect();
  }, [ref, value]);

  return (
    <textarea
      {...props}
      ref={ref}
      value={value}
      rows={1}
      className="block max-h-32 min-h-9 w-full resize-none field-sizing-content overflow-x-hidden overflow-y-auto bg-transparent py-2 text-base/snug font-normal text-foreground placeholder:text-muted-foreground/85 placeholder-shown:overflow-y-hidden focus:outline-none disabled:opacity-60 sm:text-sm/snug"
    />
  );
}

export function ChatComposer({
  context,
  children,
  ...picker
}: ProjectPickerProps & {
  context: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="sm:rounded-3xl sm:border sm:border-sf-line sm:bg-sf-inset sm:p-1">
      <div className="mb-3 flex min-w-0 items-center gap-2 sm:mb-1 sm:justify-between sm:px-1.5">
        <ProjectPicker {...picker} />
        {context}
      </div>
      <div className="rounded-3xl border border-sf-line-strong bg-sf-panel px-2.5 pt-1.5 pb-2.5 shadow-[inset_0_1px_0_var(--sf-line)] transition-colors focus-within:border-foreground/25 sm:rounded-[19px] sm:px-2 sm:pt-1 sm:pb-1.5">
        {children}
      </div>
    </div>
  );
}
