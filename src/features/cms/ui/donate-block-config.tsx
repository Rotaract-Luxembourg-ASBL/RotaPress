"use client";

import {
  FieldLabel,
  type ComponentConfig,
  type CustomField,
} from "@puckeditor/core";
import type { PuckBlocks } from "./puck-config";
import { MediaPicker } from "@/ui/media-library";
import { DonateBlock } from "./donate-block";
import { isDonationLink, isValidBic, isValidIban } from "../donation";

const version = {
  type: "custom",
  visible: false,
  render: () => <></>,
} as const;
const showField = (label: string) =>
  ({
    type: "radio",
    label,
    options: [
      { label: "Show", value: true },
      { label: "Hide", value: false },
    ],
  }) as const;

/** A text box that says at once whether the value looks right. */
function checkedField(
  label: string,
  placeholder: string,
  check: (value: string) => boolean,
  problem: string,
): CustomField<string> {
  return {
    type: "custom",
    label,
    render: ({ value, onChange, readOnly, id }) => {
      const invalid = Boolean(value.trim()) && !check(value);
      return (
        <FieldLabel label={label} readOnly={readOnly}>
          <div className="donate-checked-field">
            <input
              id={id}
              value={value}
              placeholder={placeholder}
              readOnly={readOnly}
              spellCheck={false}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${id}-problem` : undefined}
              onChange={(event) => onChange(event.target.value)}
            />
            {invalid && (
              <p className="field-error" id={`${id}-problem`} role="alert">
                {problem}
              </p>
            )}
          </div>
        </FieldLabel>
      );
    },
  };
}

const shownWhen = <T extends object>(field: T, visible: boolean) => ({
  ...field,
  visible,
});

export const donateBlockConfig: ComponentConfig<PuckBlocks["Donate"]> = {
  label: "Donate and support",
  fields: {
    version,
    title: { type: "text", label: "Heading" },
    text: { type: "textarea", label: "Short text" },
    impact: { type: "text", label: "What a gift does (optional)" },
    showBank: showField("Bank transfer"),
    accountHolder: { type: "text", label: "Account holder" },
    iban: checkedField(
      "IBAN",
      "LU28 0019 4006 4475 0000",
      isValidIban,
      "This IBAN does not add up. Check each letter and number.",
    ),
    bic: checkedField(
      "BIC (optional)",
      "BCEELULL",
      isValidBic,
      "A BIC has 8 or 11 letters and numbers.",
    ),
    reference: { type: "text", label: "Payment reference (optional)" },
    showLink: showField("Online donation page"),
    linkLabel: { type: "text", label: "Button text" },
    linkHref: checkedField(
      "Link",
      "https://",
      isDonationLink,
      "Use a secure link starting with https://.",
    ),
    showQr: showField("QR code"),
    qrAssetId: {
      type: "custom",
      label: "QR code picture",
      render: ({ value, onChange }) => (
        <FieldLabel label="QR code picture" el="div">
          <MediaPicker value={value} onChange={onChange} kind="image" />
        </FieldLabel>
      ),
    },
    qrCaption: { type: "text", label: "Under the QR code" },
  },
  defaultProps: {
    version: 1,
    title: "Support our work",
    text: "Every gift helps us run our projects. Thank you for your support.",
    impact: "",
    showBank: true,
    accountHolder: "",
    iban: "",
    bic: "",
    reference: "Donation",
    showLink: false,
    linkLabel: "Donate online",
    linkHref: "",
    showQr: false,
    qrAssetId: "",
    qrCaption: "Scan with your banking app",
  },
  // Each part's details appear only while that part is shown.
  resolveFields: ({ props }, { fields }) => ({
    ...fields,
    accountHolder: shownWhen(fields.accountHolder, props.showBank),
    iban: shownWhen(fields.iban, props.showBank),
    bic: shownWhen(fields.bic, props.showBank),
    reference: shownWhen(fields.reference, props.showBank),
    linkLabel: shownWhen(fields.linkLabel, props.showLink),
    linkHref: shownWhen(fields.linkHref, props.showLink),
    qrAssetId: shownWhen(fields.qrAssetId, props.showQr),
    qrCaption: shownWhen(fields.qrCaption, props.showQr),
  }),
  render: (props) => <DonateBlock {...props} editing />,
};
