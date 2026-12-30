"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  DEFAULT_TOOL_CATEGORY,
  DEFAULT_TOOL_CONDITION,
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  TOOL_LIMITS,
  type ToolCategory,
  type ToolCondition,
} from "../../../convex/lib/toolConstants";
import { getErrorMessage } from "@/lib/errors";

export interface ToolFormValues {
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
}

export const EMPTY_TOOL_FORM: ToolFormValues = {
  name: "",
  category: DEFAULT_TOOL_CATEGORY,
  condition: DEFAULT_TOOL_CONDITION,
  description: "",
};

const inputClass =
  "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 shadow-xs";

function ToolFormBody({
  title,
  initialValues,
  onClose,
  onSubmit,
}: {
  title: string;
  initialValues: ToolFormValues;
  onClose: () => void;
  onSubmit: (values: ToolFormValues) => Promise<void>;
}) {
  const ids = useId();
  const [values, setValues] = useState<ToolFormValues>(initialValues);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameId = `${ids}-name`;
  const categoryId = `${ids}-category`;
  const conditionId = `${ids}-condition`;
  const descriptionId = `${ids}-description`;
  const nameHintId = `${ids}-name-hint`;
  const descriptionHintId = `${ids}-description-hint`;
  const errorId = `${ids}-error`;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed: ToolFormValues = {
      ...values,
      name: values.name.trim(),
      description: values.description.trim(),
    };

    if (trimmed.name.length < TOOL_LIMITS.NAME_MIN || trimmed.name.length > TOOL_LIMITS.NAME_MAX) {
      setError(
        `Name must be between ${TOOL_LIMITS.NAME_MIN} and ${TOOL_LIMITS.NAME_MAX} characters.`,
      );
      return;
    }
    if (
      trimmed.description.length < TOOL_LIMITS.DESCRIPTION_MIN ||
      trimmed.description.length > TOOL_LIMITS.DESCRIPTION_MAX
    ) {
      setError(
        `Description must be between ${TOOL_LIMITS.DESCRIPTION_MIN} and ${TOOL_LIMITS.DESCRIPTION_MAX} characters.`,
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed);
    } catch (err) {
      setError(getErrorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-5 sm:p-6" noValidate>
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>

      {error ? (
        <p
          id={errorId}
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}

      <div>
        <label htmlFor={nameId} className="block text-sm font-medium text-slate-800">
          Name
        </label>
        <input
          id={nameId}
          type="text"
          required
          autoFocus
          maxLength={TOOL_LIMITS.NAME_MAX}
          value={values.name}
          onChange={(event) => setValues({ ...values, name: event.target.value })}
          aria-describedby={nameHintId}
          className={inputClass}
        />
        <p id={nameHintId} className="mt-1 text-xs text-slate-500">
          {values.name.length}/{TOOL_LIMITS.NAME_MAX} characters
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={categoryId} className="block text-sm font-medium text-slate-800">
            Category
          </label>
          <select
            id={categoryId}
            value={values.category}
            onChange={(event) =>
              setValues({ ...values, category: event.target.value as ToolCategory })
            }
            className={inputClass}
          >
            {TOOL_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={conditionId} className="block text-sm font-medium text-slate-800">
            Condition
          </label>
          <select
            id={conditionId}
            value={values.condition}
            onChange={(event) =>
              setValues({ ...values, condition: event.target.value as ToolCondition })
            }
            className={inputClass}
          >
            {TOOL_CONDITIONS.map((condition) => (
              <option key={condition} value={condition}>
                {condition}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor={descriptionId} className="block text-sm font-medium text-slate-800">
          Description
        </label>
        <textarea
          id={descriptionId}
          required
          rows={4}
          maxLength={TOOL_LIMITS.DESCRIPTION_MAX}
          value={values.description}
          onChange={(event) => setValues({ ...values, description: event.target.value })}
          aria-describedby={descriptionHintId}
          className={inputClass}
        />
        <p id={descriptionHintId} className="mt-1 text-xs text-slate-500">
          {values.description.length}/{TOOL_LIMITS.DESCRIPTION_MAX} characters
        </p>
      </div>

      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {submitting ? "Saving..." : "Save listing"}
        </button>
      </div>
    </form>
  );
}

/**
 * Create/Edit dialog built on the native <dialog> element:
 * focus is trapped inside while open, Escape closes it, and focus returns to the opener.
 * Every field has a visible <label>. No UI dependency required.
 */
export function ToolFormDialog({
  open,
  title,
  initialValues,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  initialValues: ToolFormValues;
  onClose: () => void;
  onSubmit: (values: ToolFormValues) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-label={title}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl p-0 shadow-xl backdrop:bg-black/40"
    >
      {open ? (
        <ToolFormBody
          title={title}
          initialValues={initialValues}
          onClose={onClose}
          onSubmit={onSubmit}
        />
      ) : null}
    </dialog>
  );
}
