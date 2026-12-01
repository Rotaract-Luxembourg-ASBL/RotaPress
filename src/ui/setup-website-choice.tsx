"use client";

import Image from "next/image";
import { kits, type KitId } from "@/features/cms/kits/catalogue";

const summaries: Record<KitId, string> = {
  "rotary-service": "Classic blue, service projects and club life.",
  "rotaract-action": "Cranberry, community action and young leaders.",
};

export function SetupWebsiteChoice({
  value,
  onChange,
}: {
  value: KitId | null;
  onChange: (value: KitId | null) => void;
}) {
  return (
    <fieldset className="form-stack setup-template-choice">
      <legend>Choose your website</legend>
      <p className="field-help">
        Your choice goes live when you create the club. You can change every
        page, the menu and the colors afterwards.
      </p>
      <div className="setup-template-options">
        {(Object.keys(kits) as KitId[]).map((id) => (
          <label key={id}>
            <Image
              src={`/kit-previews/${id}.png`}
              alt={`${kits[id].name} homepage preview`}
              width={480}
              height={300}
              loading="eager"
            />
            <span>
              <input
                type="radio"
                name="templateId"
                checked={value === id}
                onChange={() => onChange(id)}
              />{" "}
              {kits[id].name}
            </span>
            <span className="field-help">{summaries[id]}</span>
          </label>
        ))}
        <label>
          <span>
            <input
              type="radio"
              name="templateId"
              checked={value === null}
              onChange={() => onChange(null)}
            />{" "}
            Start without a template
          </span>
          <span className="field-help">
            A simple welcome page with your club name and description. Add
            pages or choose a template later.
          </span>
        </label>
      </div>
    </fieldset>
  );
}
