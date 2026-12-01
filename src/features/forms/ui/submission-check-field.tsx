import { useSyncExternalStore, type Ref } from "react";

const subscribe = () => () => undefined;

/** False in the server-rendered page and when JavaScript is off. */
export function useScriptsRunning(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/**
 * A field that people and assistive technology never meet: it is off screen,
 * hidden from screen readers and outside the keyboard order. Bots that fill in
 * every field fill this one, and the server refuses their response.
 */
export function HiddenCheckField({
  inputRef,
}: {
  inputRef: Ref<HTMLInputElement>;
}) {
  return (
    <div className="forms-check-field" aria-hidden="true">
      <label>
        Leave this empty
        <input
          ref={inputRef}
          type="text"
          name="rp-check-extra"
          tabIndex={-1}
          autoComplete="off"
          defaultValue=""
        />
      </label>
    </div>
  );
}

/** Shown instead of a silent failure when the browser runs no JavaScript. */
export function ScriptRequiredNote() {
  return (
    <noscript>
      <p className="forms-script-note">
        This form needs JavaScript to send your answers. Turn on JavaScript in
        your browser and reload the page, or contact the club another way.
      </p>
    </noscript>
  );
}
