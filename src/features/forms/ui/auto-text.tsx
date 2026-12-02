"use client";

import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type Ref,
  type TextareaHTMLAttributes,
} from "react";

/**
 * Text typed straight onto the form. The box grows with its text, so it reads
 * like the heading or sentence it becomes. One line only unless `multiline`.
 */
export function AutoText({
  value,
  multiline = false,
  ref,
  ...props
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value"> & {
  value: string;
  multiline?: boolean;
  ref?: Ref<HTMLTextAreaElement | null>;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle<HTMLTextAreaElement | null, HTMLTextAreaElement | null>(
    ref,
    () => box.current,
  );
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      {...props}
      ref={box}
      rows={1}
      value={value}
      onKeyDown={(event) => {
        if (!multiline && event.key === "Enter") event.preventDefault();
        props.onKeyDown?.(event);
      }}
    />
  );
}
