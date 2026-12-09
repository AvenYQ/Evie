import type { EvieTranslateKind } from "@t3tools/shared/evieAssistContracts";

export interface PromptEnhanceContextBlock {
  readonly projectRules?: { readonly fileName: string; readonly content: string } | undefined;
  readonly gitSummary?: string | undefined;
  readonly recentTurns?: string | undefined;
  readonly customPreference?: string | undefined;
  readonly targetLocale?: string | undefined;
}

const LOCALE_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  zh: "Simplified Chinese (简体中文)",
  "zh-cn": "Simplified Chinese (简体中文)",
  "zh-hans": "Simplified Chinese (简体中文)",
  "zh-tw": "Traditional Chinese (繁體中文)",
  en: "English",
  ja: "Japanese (日本語)",
  ko: "Korean (한국어)",
  de: "German",
  es: "Spanish",
  fr: "French",
  pl: "Polish",
  "pt-br": "Brazilian Portuguese",
  ru: "Russian",
  sv: "Swedish",
};

function resolveLocaleLanguageName(locale: string): string {
  const normalized = locale.trim().toLowerCase();
  return (
    LOCALE_LANGUAGE_NAMES[normalized] ??
    LOCALE_LANGUAGE_NAMES[normalized.split("-")[0] ?? ""] ??
    locale
  );
}

/**
 * Builds the prompt-enhancement prompt sent through Evie's native TextGeneration channel.
 * Output follows `TranscriptionPostProcessingOutput` (`{"transcription": "..."}`) so every
 * configured coding-agent driver and custom text generator works without extra schema plumbing.
 */
export function buildEviePromptEnhancePrompt(
  draft: string,
  context: PromptEnhanceContextBlock,
): string {
  const sections: string[] = [
    "You are a senior software engineering prompt editor inside Evie.",
    "Your job is to REWRITE and UPGRADE the user's rough draft into a clearer, more specific, directly actionable prompt for a coding agent.",
    "IMPORTANT: Do NOT simply copy, clean up typos, or echo the draft verbatim. Always meaningfully clarify the goal, scope, constraints, and verification expectation while staying strictly faithful to the user's intent.",
    "Strict rules:",
    "- Keep the user's original language (Chinese draft -> Chinese rewrite; English draft -> English rewrite) unless the custom preference asks for another language.",
    "- Preserve every file path, code symbol, command, URL, @mention, and technical term verbatim.",
    "- Only reference changed Git files or recent conversation context when they genuinely relate to the user's draft; ignore unrelated edits.",
    "- Do NOT copy boilerplate project rules (such as 'Always reply in Chinese') into the prompt unless the user asked for it.",
    "- Do NOT invent unrelated features or requirements the user did not ask for.",
    "- For brief or vague drafts, expand them into a crisp, concrete engineering instruction (clear goal, key areas to check/update, and expected verification).",
    "- Do NOT answer the prompt or explain what you changed; return ONLY the rewritten prompt.",
  ];

  const customPref = context.customPreference?.trim();
  if (customPref) {
    sections.push(
      `\n<user_rewrite_preferences>\n${customPref.slice(0, 1000)}\n</user_rewrite_preferences>`,
    );
  }

  if (context.projectRules) {
    sections.push(
      `\n<project_rules file="${context.projectRules.fileName}">\n${context.projectRules.content}\n</project_rules>`,
    );
  }

  if (context.gitSummary) {
    sections.push(`\n<git_workspace_status>\n${context.gitSummary}\n</git_workspace_status>`);
  }

  if (context.recentTurns) {
    sections.push(
      `\n<recent_conversation_context>\n${context.recentTurns}\n</recent_conversation_context>`,
    );
  }

  sections.push(`\n<user_draft>\n${draft}\n</user_draft>`);
  sections.push(
    '\nOutput format: return ONLY a valid JSON object {"transcription": "<rewritten prompt>"} with no Markdown fences or commentary. Note: the key name "transcription" is solely an internal transport field; its value MUST be your upgraded, rewritten prompt (never a verbatim copy of the draft).',
  );

  return sections.join("\n");
}

/**
 * Builds the translation prompt for thinking traces, step summaries, or newly generated thread titles.
 */
export function buildEvieTranslationPrompt(input: {
  readonly kind: EvieTranslateKind;
  readonly text: string;
  readonly targetLocale: string;
}): string {
  const languageName = resolveLocaleLanguageName(input.targetLocale);

  const roleInstructions =
    input.kind === "title"
      ? [
          `Translate or localize this chat thread title into natural, concise ${languageName}.`,
          "- Keep it short (ideally <= 18 Chinese characters or <= 48 Latin characters), natural, and scannable in a sidebar.",
          "- Preserve technical names, product names, file names, branch names, and code identifiers verbatim.",
          "- No surrounding quotes, no trailing period, no explanations.",
        ]
      : input.kind === "step"
        ? [
            `Translate this single-line coding agent activity summary into concise, idiomatic ${languageName}.`,
            "- Keep it on one short line suitable for an activity log row.",
            "- Preserve all file paths, symbol names, CLI commands, flags, and inline code verbatim.",
            "- Do not add prefixes or commentary.",
          ]
        : [
            `Translate this coding agent reasoning/thinking trace into clear, idiomatic ${languageName}.`,
            "- Preserve Markdown structure (headings, lists, paragraphs, line breaks).",
            "- Strictly keep fenced code blocks, inline `code`, file paths, symbol identifiers, CLI commands, and URLs untouched verbatim.",
            "- Translate prose naturally for developers without over-translating established technical terms.",
          ];

  return [
    ...roleInstructions,
    "",
    "<source_text>",
    input.text,
    "</source_text>",
    "",
    'Return only a JSON object with a single "transcription" string containing ONLY the translated text. Do not include Markdown fences around the JSON or extra commentary.',
  ].join("\n");
}

/** Cleans stray outer quotes or wrappers that smaller text-generation models occasionally emit. */
export function sanitizeEvieGeneratedText(
  raw: string,
  kind: EvieTranslateKind | "enhance",
): string {
  let text = raw.trim();
  if (kind === "title") {
    text = text.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
    if (
      (text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("'") && text.endsWith("'")) ||
      (text.startsWith("“") && text.endsWith("”")) ||
      (text.startsWith("「") && text.endsWith("」"))
    ) {
      text = text.slice(1, -1).trim();
    }
    text = text.replace(/[。．.]+$/u, "").trim();
  }
  return text;
}
