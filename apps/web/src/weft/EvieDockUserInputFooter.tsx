import { ChevronLeftIcon } from "lucide-react";
import { memo } from "react";

import { useWeftMessages } from "./i18n";

export interface EvieDockUserInputFooterProps {
  readonly allowCustomAnswer: boolean;
  readonly hasOptions: boolean;
  readonly customAnswer: string;
  readonly selectedCount: number;
  readonly multiSelect: boolean;
  readonly pendingAction: {
    readonly questionIndex: number;
    readonly isLastQuestion: boolean;
    readonly canAdvance: boolean;
    readonly isResponding: boolean;
    readonly isComplete: boolean;
  };
  readonly disabled: boolean;
  readonly voiceInputActive: boolean;
  readonly onChangeCustomAnswer: (value: string) => void;
  readonly onPrevious: () => void;
  readonly onSubmit: () => void;
}

/**
 * In-capsule action bar for portaled question cards: keeps option selection, optional custom
 * reply input, Previous, Next, and Submit together inside the Smart Capsule with zero split-brain.
 */
export const EvieDockUserInputFooter = memo(function EvieDockUserInputFooter({
  allowCustomAnswer,
  hasOptions,
  customAnswer,
  selectedCount,
  multiSelect,
  pendingAction,
  disabled,
  voiceInputActive,
  onChangeCustomAnswer,
  onPrevious,
  onSubmit,
}: EvieDockUserInputFooterProps) {
  const t = useWeftMessages();
  const submitDisabled =
    disabled ||
    pendingAction.isResponding ||
    (!voiceInputActive &&
      (pendingAction.isLastQuestion ? !pendingAction.isComplete : !pendingAction.canAdvance));

  const submitLabel = pendingAction.isResponding
    ? t.dockInputSubmitting
    : pendingAction.isLastQuestion
      ? t.dockInputSubmit
      : t.dockInputNext;

  return (
    <div data-evie-dock-part="input-footer">
      {allowCustomAnswer ? (
        <input
          type="text"
          data-evie-dock-part="input-custom"
          value={customAnswer}
          disabled={disabled || pendingAction.isResponding}
          placeholder={hasOptions ? t.dockCustomAnswerPlaceholder : t.dockTypeAnswerPlaceholder}
          aria-label={hasOptions ? t.dockCustomAnswerPlaceholder : t.dockTypeAnswerPlaceholder}
          onChange={(event) => onChangeCustomAnswer(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!submitDisabled) onSubmit();
          }}
        />
      ) : (
        <span data-evie-dock-part="input-hint">
          {multiSelect && selectedCount > 0 ? t.dockSelectedCount(selectedCount) : ""}
        </span>
      )}

      <div data-evie-dock-part="input-actions">
        {pendingAction.questionIndex > 0 ? (
          <button
            type="button"
            data-evie-dock-part="input-prev"
            disabled={pendingAction.isResponding}
            onClick={onPrevious}
          >
            <ChevronLeftIcon aria-hidden className="size-3 shrink-0" />
            <span>{t.dockInputPrevious}</span>
          </button>
        ) : null}
        <button
          type="button"
          data-evie-dock-part="input-submit"
          disabled={submitDisabled}
          onClick={onSubmit}
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
});
