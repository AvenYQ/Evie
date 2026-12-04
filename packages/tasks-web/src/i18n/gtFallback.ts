import { mFallback, msg, type GT, type GTOptions } from "gt-react";

type MsgCallable = (...args: readonly unknown[]) => string;

/**
 * Fallback GT tag that renders the English source without a `<GTProvider>`.
 * Replaces v11's `gtFallback` export for default parameters and unit tests.
 */
export const gtFallback: GT = ((
  first: TemplateStringsArray | GTOptions,
  ...rest: readonly unknown[]
) =>
  Array.isArray(first)
    ? mFallback((msg as unknown as MsgCallable)(first, ...rest))
    : (strings: TemplateStringsArray, ...holes: readonly unknown[]) =>
        mFallback((msg(first as GTOptions) as unknown as MsgCallable)(strings, ...holes))) as GT;
