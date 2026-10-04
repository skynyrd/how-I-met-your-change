import {
  type Answer,
  type EffortLevel,
  type ModelOption,
  type ModelSetting,
  richTextToPlain,
} from "@himyc/schema";
import {
  type FormEvent,
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { type ApiDataSource, isOfflinePage } from "../data/source";
import { ModelOptions } from "../new/ModelOptions";
import { EFFORT_LEVELS } from "../new/modelChoice";
import { answerMeta, labelFor } from "../new/modelNames";
import styles from "./AskBox.module.css";
import { Markdown } from "./Markdown";

const MODEL_KEY = "himyc-question-model";

function loadSetting(): ModelSetting {
  try {
    return JSON.parse(localStorage.getItem(MODEL_KEY) ?? "{}") as ModelSetting;
  } catch {
    return {};
  }
}

interface Live {
  question: string;
  note?: { n: number; text: string };
  text: string;
  status: string;
  error?: string;
}

export interface AskBoxHandle {
  focus(): void;
}

/**
 * Ask about this step, or about one of its notes (Epic 12): a quiet input,
 * answers in the reading flow (not chat bubbles), the model and effort
 * chosen per question. The step's box sits under the explanation; a note's
 * compact box opens under the note itself and keeps its answers there.
 */
export const AskBox = forwardRef<
  AskBoxHandle,
  {
    api: ApiDataSource;
    storyId: string | null;
    stepId: string;
    stepLabel: string;
    /** The note this box is about (a note's box); null for the step's. */
    note: { n: number; text: string } | null;
    /** This box's answers (the step's own, or the note's). */
    answers: Answer[];
    onAnswer: (a: Answer) => void;
    /** A note's box: the question form is shown (else only its answers). */
    open?: boolean;
    /** A note's box: closes the form. */
    onClose?: () => void;
    /** The step's box: a note's box is open instead (one question at a time). */
    elsewhere?: { n: number; onBack: () => void } | null;
    suggestions?: string[];
  }
>(function AskBox(
  {
    api,
    storyId,
    stepId,
    stepLabel,
    note,
    answers,
    onAnswer,
    open = true,
    onClose,
    elsewhere = null,
    suggestions = [],
  },
  ref,
) {
  const [question, setQuestion] = useState("");
  const [live, setLive] = useState<Live | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [setting, setSetting] = useState<ModelSetting>(loadSetting);
  const input = useRef<HTMLTextAreaElement>(null);
  const abort = useRef<AbortController | null>(null);
  const titleId = useId();
  const inputId = useId();
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);

  const enabled = !!storyId && api.connected;
  const offline = isOfflinePage();
  const forNote = note !== null;
  const showForm = enabled && (forNote ? open : !elsewhere);

  useEffect(() => {
    if (!enabled || !showForm) return;
    api
      .models()
      .then(setModels)
      .catch(() => setModels([]));
  }, [api, enabled, showForm]);
  // leaving the step stops following an answer; moving on from a note does not
  // (the answer still arrives, and its note's row counts it)
  useEffect(
    () => () => {
      if (!forNote) abort.current?.abort();
    },
    [forNote],
  );

  // a note's box takes the focus when it opens, without moving the page far
  useEffect(() => {
    if (!forNote || !open || !enabled) return;
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest" });
  }, [forNote, open, enabled]);

  const choose = (patch: Partial<ModelSetting>) => {
    const next = { ...setting, ...patch };
    if (!next.model) delete next.model;
    if (!next.effort) delete next.effort;
    setSetting(next);
    try {
      localStorage.setItem(MODEL_KEY, JSON.stringify(next));
    } catch {}
  };

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || !enabled || live) return;
    setQuestion("");
    const ac = new AbortController();
    abort.current = ac;
    const focus = note ?? undefined;
    setLive({
      question: text,
      ...(focus ? { note: focus } : {}),
      text: "",
      status: `Asking ${labelFor(setting.model ?? "sonnet", models)}`,
    });
    try {
      const { answerId } = await api.ask(storyId!, {
        question: text,
        stepId,
        ...(focus ? { note: focus } : {}),
        ...(setting.model || setting.effort ? { model: setting } : {}),
      });
      await api.followAnswer(
        answerId,
        (e) => {
          if (e.type === "delta")
            setLive((l) => (l ? { ...l, text: l.text + e.text, status: "" } : l));
          else if (e.type === "activity" || e.type === "tool")
            setLive((l) => (l ? { ...l, status: e.summary } : l));
          else if (e.type === "done") {
            onAnswer(e.answer);
            setLive(null);
          } else if (e.type === "error")
            setLive((l) => (l ? { ...l, status: "", error: e.error.message } : l));
        },
        ac.signal,
      );
    } catch (e) {
      if (!ac.signal.aborted)
        setLive((l) => (l ? { ...l, status: "", error: (e as Error).message } : l));
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  // nothing to show: an offline page without saved questions, a note nobody asked about
  if (offline && !answers.length) return null;
  if (forNote && !answers.length && !live && !showForm) return null;

  const title = offline
    ? "Saved questions"
    : forNote
      ? `Questions about note ${note.n}`
      : "Ask about this step";
  return (
    <section
      className={forNote ? styles.askNote : styles.ask}
      aria-labelledby={titleId}
      data-ask={forNote ? "note" : "step"}
    >
      <h3 id={titleId} className={forNote ? styles.noteTitle : styles.title}>
        {title}
      </h3>

      {answers.length || live ? (
        <ol className={styles.thread} aria-label="Questions and answers">
          {answers.map((a) => (
            <li key={a.id}>
              <p className={styles.q}>
                {a.note && !forNote ? (
                  <span className={styles.about}>Note {a.note.n} · </span>
                ) : null}
                {a.question}
              </p>
              <Markdown text={a.answer} className={styles.a} />
              <p className={styles.meta}>{answerMeta(a)}</p>
            </li>
          ))}
          {live ? (
            <li aria-live="polite" aria-busy={!live.error}>
              <p className={styles.q}>{live.question}</p>
              {live.text ? <Markdown text={live.text} className={styles.a} /> : null}
              {live.status ? <p className={styles.status}>{live.status}…</p> : null}
              {live.error ? (
                <p className={styles.error} role="alert">
                  {live.error}{" "}
                  <button type="button" className={styles.link} onClick={() => setLive(null)}>
                    Dismiss
                  </button>
                </p>
              ) : null}
            </li>
          ) : null}
        </ol>
      ) : null}

      {showForm ? (
        <form className={styles.form} onSubmit={submit}>
          {note ? (
            <p className={styles.focus}>
              About note {note.n}: <em>{plainStart(note.text)}</em>
              {onClose ? (
                <>
                  {" "}
                  <button type="button" className={styles.link} onClick={onClose}>
                    close
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          <label htmlFor={inputId} className="visually-hidden">
            Your question about {note ? `note ${note.n}` : stepLabel}
          </label>
          <textarea
            id={inputId}
            ref={input}
            className={styles.input}
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && onClose) {
                e.stopPropagation();
                onClose();
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(question);
              }
            }}
            placeholder={note ? "Why is this line needed?" : "Why didn't they just…?"}
            disabled={!!live}
          />
          <div className={styles.controls}>
            <label className={styles.select}>
              <span className="visually-hidden">Model for answers</span>
              <select
                value={setting.model ?? ""}
                onChange={(e) => choose({ model: e.target.value })}
                aria-label="Model for answers"
              >
                <ModelOptions models={models} defaultModel="sonnet" />
              </select>
            </label>
            <label className={styles.select}>
              <span className="visually-hidden">Effort for answers</span>
              <select
                value={setting.effort ?? ""}
                onChange={(e) => choose({ effort: e.target.value as EffortLevel })}
                aria-label="Effort for answers"
              >
                <option value="">Default effort</option>
                {EFFORT_LEVELS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={styles.go} disabled={!question.trim() || !!live}>
              Ask <span aria-hidden="true">↵</span>
            </button>
          </div>
          {!forNote && !answers.length && !live && suggestions.length ? (
            <ul className={styles.suggestions} aria-label="Suggested questions">
              {suggestions.map((sq) => (
                <li key={sq}>
                  <button type="button" className={styles.link} onClick={() => void ask(sq)}>
                    {sq}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </form>
      ) : enabled && elsewhere ? (
        <p className={styles.off}>
          You are asking about note {elsewhere.n}, under the note.{" "}
          <button type="button" className={styles.link} onClick={elsewhere.onBack}>
            Ask about the whole step instead
          </button>
        </p>
      ) : offline || forNote ? null : (
        <p className={styles.off}>
          Questions are answered by your Claude Code through the local engine. Open a story you told
          with <code>himyc</code> to ask about it.
        </p>
      )}
    </section>
  );
});

/** The note's first words without markup (no stray backticks or {{tokens}}). */
function plainStart(t: string) {
  const s = richTextToPlain(t).replace(/\s+/g, " ").trim();
  return s.length > 80 ? `${s.slice(0, 79)}…` : s;
}
