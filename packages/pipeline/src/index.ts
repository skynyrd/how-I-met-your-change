// @himyc/pipeline — staged analysis: change → ChangeStory (Epic 07).
export { Checker, localRef } from "./checks";
export { changeHeader, type RepoContextLike, repoGist, section } from "./context";
export { IdSpace, Scope } from "./convert";
export { collapseWarnings, describeViolations, fitStory, fitText, type Warning } from "./fit";
export {
  type AnalyzeInput,
  type AnalyzeOptions,
  type AnalyzeResult,
  analyzeChange,
  DEFAULT_INVESTIGATION,
  DEFAULT_LIMITS,
  PIPELINE_VERSION,
  type PipelineEvent,
  type StageCache,
  type StageId,
  storyIdFor,
  TESTS_NOT_EXPLAINED,
} from "./pipeline";
export { countKey, lastString, type ProgressEvent, ProgressTracker } from "./progress";
export * as prompts from "./prompts";
export {
  type AskOptions,
  type AskResult,
  answerQuestion,
  QUESTION_SYSTEM,
  type QuestionFocus,
  questionContext,
} from "./questions";
export { ContextRegistry, type RepoReader, repoTools } from "./repo-tools";
export * from "./schemas";
export {
  printedHunks,
  type StepHunk,
  stepHunks,
  stepHunksText,
  walkthroughAdvice,
} from "./walkthrough";
