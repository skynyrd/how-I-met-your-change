import type { Answer, EffortLevel, ModelOption, ModelSetting } from "@himyc/schema";
import {
  type FormEvent,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { type ApiDataSource, savedAnswers } from "../data/source";
import { EFFORT_LEVELS } from "../new/modelChoice";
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
 * Ask about this step (Epic 12): a quiet input under the step, answers in the
 * reading flow (not chat bubbles), the model and effort chosen per question.
 */
export const AskBox = forwardRef<
  AskBoxHandle,
  {
    api: ApiDataSource;
    storyId: string | null;
    stepId: string;
    stepLabel: string;
    note: { n: number; text: string } | null;
    onClearNote: () => void;
    suggestions: string[];
  }
>(function AskBox({ api, storyId, stepId, stepLabel, note, onClearNote, suggestions }, ref) {
  const [question, setQuestion] = useState("");
  // an exported offline page shows its saved questions, read-only (Epic 16)
  const saved = savedAnswers(stepId);
  const [answers, setAnswers] = useState<Answer[]>(() => saved ?? []);
  const [live, setLive] = useState<Live | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [setting, setSetting] = useState<ModelSetting>(loadSetting);
  const input = useRef<HTMLTextAreaElement>(null);
  const abort = useRef<AbortController | null>(null);
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);

  const enabled = !!storyId && api.connected;

  useEffect(() => {
    if (!enabled) return;
    api
      .answers(storyId!)
      .then((all) => setAnswers(all.filter((a) => a.stepId === stepId)))
      .catch(() => setAnswers([]));
    api
      .models()
      .then(setModels)
      .catch(() => setModels([]));
    return () => abort.current?.abort();
  }, [api, storyId, stepId, enabled]);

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
      status: "Asking Claude",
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
            setAnswers((a) => [...a, e.answer]);
            setLive(null);
            onClearNote();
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

  if (saved && !answers.length) return null;

  return (
    <section className={styles.ask} aria-labelledby={`ask-${stepId}`}>
      <h3 id={`ask-${stepId}`} className={styles.title}>
        {saved ? "Saved questions" : `Ask about ${note ? `note ${note.n}` : "this step"}`}
      </h3>

      {answers.length || live ? (
        <ol className={styles.thread} aria-label="Questions and answers">
          {answers.map((a) => (
            <li key={a.id}>
              <p className={styles.q}>
                {a.note ? <span className={styles.about}>Note {a.note.n} · </span> : null}
                {a.question}
              </p>
              <Markdown text={a.answer} className={styles.a} />
              <p className={styles.meta}>
                {a.model}
                {a.effort ? ` · ${a.effort}` : ""}
                {a.durationMs ? ` · ${Math.round(a.durationMs / 1000)}s` : ""}
                {a.filesRead.length ? ` · read ${a.filesRead.join(", ")}` : ""}
              </p>
            </li>
          ))}
          {live ? (
            <li aria-live="polite" aria-busy={!live.error}>
              <p className={styles.q}>
                {live.note ? <span className={styles.about}>Note {live.note.n} · </span> : null}
                {live.question}
              </p>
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

      {enabled ? (
        <form className={styles.form} onSubmit={submit}>
          {note ? (
            <p className={styles.focus}>
              About note {note.n}: <em>{plainStart(note.text)}</em>{" "}
              <button type="button" className={styles.link} onClick={onClearNote}>
                ask about the whole step instead
              </button>
            </p>
          ) : null}
          <label htmlFor={`q-${stepId}`} className="visually-hidden">
            Your question about {note ? `note ${note.n}` : stepLabel}
          </label>
          <textarea
            id={`q-${stepId}`}
            ref={input}
            className={styles.input}
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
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
                <option value="">Default (sonnet)</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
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
              Ask ↵
            </button>
          </div>
          {!answers.length && !live && suggestions.length ? (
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
      ) : saved ? null : (
        <p className={styles.off}>
          Questions are answered by your Claude Code through the local engine. Open a story you told
          with <code>himyc</code> to ask about it.
        </p>
      )}
    </section>
  );
});

function plainStart(t: string) {
  const s = t
    .replace(/\{\{(ref|claim|concept):[^}]+\}\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > 80 ? `${s.slice(0, 79)}…` : s;
}
