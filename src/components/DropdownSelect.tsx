import { Check, ChevronDown } from 'lucide-solid';
import { createSignal, For, type JSX, onCleanup, onMount, Show } from 'solid-js';

export interface DropdownOption {
  value: string;
  label: string;
  /** Dot color shown before the label (e.g. tier color). */
  swatch?: string;
}

interface DropdownSelectProps {
  id?: string;
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  triggerStyle?: JSX.CSSProperties;
}

let instanceCount = 0;

export default function DropdownSelect(props: DropdownSelectProps) {
  const uid = props.id ?? `dropdown-${++instanceCount}`;
  const optionId = (index: number) => `${uid}-option-${index}`;

  let trigger!: HTMLButtonElement;
  let menu!: HTMLDivElement;
  let open = false;
  const [isOpen, setIsOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);

  const selectedIndex = () =>
    props.options.findIndex((option) => option.value === props.value);
  const currentLabel = () => props.options[selectedIndex()]?.label ?? '';

  const scrollActive = () => {
    menu
      .querySelector<HTMLElement>('.select-option.is-active')
      ?.scrollIntoView({ block: 'nearest' });
  };

  const position = () => {
    const rect = trigger.getBoundingClientRect();
    const gap = 4;
    const edge = 8;
    menu.style.left = `${rect.left}px`;
    menu.style.width = `${rect.width}px`;
    menu.style.top = `${rect.bottom + gap}px`;
    menu.style.bottom = 'auto';

    const height = menu.offsetHeight;
    if (rect.bottom + gap + height > window.innerHeight - edge) {
      const above = rect.top - gap - height;
      menu.style.top = `${above >= edge ? above : Math.max(edge, window.innerHeight - edge - height)}px`;
    }
  };

  const closeMenu = () => {
    if (!open) return;
    menu.hidePopover();
    open = false;
    setIsOpen(false);
  };

  const openMenu = () => {
    if (open) return;
    const index = selectedIndex();
    setActive(index >= 0 ? index : 0);
    menu.showPopover();
    open = true;
    setIsOpen(true);
    position();
    menu.focus();
    scrollActive();
  };

  const move = (delta: number) => {
    const count = props.options.length;
    if (!count) return;
    setActive((current) => (current + delta + count) % count);
    scrollActive();
  };

  const choose = (index: number) => {
    const option = props.options[index];
    if (!option) return;
    props.onChange(option.value);
    closeMenu();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openMenu();
      }
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        move(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        move(-1);
        break;
      case 'Home':
        event.preventDefault();
        setActive(0);
        scrollActive();
        break;
      case 'End':
        event.preventDefault();
        setActive(props.options.length - 1);
        scrollActive();
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        choose(active());
        break;
      case 'Escape':
        event.preventDefault();
        closeMenu();
        break;
      case 'Tab':
        closeMenu();
        break;
    }
  };

  const onToggle = (event: Event) => {
    if ((event as unknown as { newState?: string }).newState === 'open') return;
    open = false;
    setIsOpen(false);
    if (menu.contains(document.activeElement)) trigger.focus();
  };

  onMount(() => {
    // With <label for>, the button's name would be the label text only; include the value.
    const label = trigger.labels?.[0];
    if (label) {
      label.id ||= `${uid}-label`;
      trigger.setAttribute('aria-labelledby', `${label.id} ${uid}-value`);
    }

    const onScroll = (event: Event) => {
      if (!open) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      closeMenu();
    };
    const onResize = () => closeMenu();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    });
  });

  return (
    <>
      <button
        type="button"
        id={props.id}
        ref={trigger}
        class="select-trigger"
        style={props.triggerStyle}
        aria-haspopup="listbox"
        aria-expanded={isOpen()}
        onPointerDown={(event) => {
          // Keep the popover's own light-dismiss from fighting the click toggle.
          if (open) event.preventDefault();
        }}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span id={`${uid}-value`} class="select-value">
          {currentLabel()}
        </span>
        <ChevronDown aria-hidden="true" />
      </button>

      <div
        ref={menu}
        class="select-menu"
        popover="auto"
        role="listbox"
        tabindex="-1"
        aria-activedescendant={isOpen() ? optionId(active()) : undefined}
        on:toggle={onToggle}
        onKeyDown={onKeyDown}
      >
        <For each={props.options}>
          {(option, index) => (
            <div
              id={optionId(index())}
              class="select-option"
              classList={{
                'is-active': index() === active(),
                'is-selected': option.value === props.value,
              }}
              role="option"
              aria-selected={option.value === props.value}
              onPointerDown={(event) => {
                event.preventDefault();
                choose(index());
              }}
              onPointerMove={() => setActive(index())}
            >
              <Show when={option.swatch}>
                <span class="select-swatch" style={{ background: option.swatch }} />
              </Show>
              <span class="select-option-label">{option.label}</span>
              <Show when={option.value === props.value}>
                <Check class="select-check" aria-hidden="true" />
              </Show>
            </div>
          )}
        </For>
      </div>
    </>
  );
}
