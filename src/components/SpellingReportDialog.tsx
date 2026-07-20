"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  LeaderboardApiError,
  submitSpellingReport,
} from "@/lib/leaderboard";
import type { SpellingReportField } from "@/lib/leaderboard-types";
import type { InputMethod, Station } from "@/lib/types";

const FIELD_OPTIONS: { value: SpellingReportField; label: string }[] = [
  { value: "jyutping", label: "粤拼（分音节含声调）" },
  { value: "fullPinyin", label: "全拼（分音节）" },
  { value: "pinyin", label: "连写拼音" },
  { value: "name", label: "站名汉字" },
  { value: "other", label: "其他" },
];

function currentForField(station: Station, field: SpellingReportField): string {
  if (field === "jyutping") return station.fullJyutping || station.jyutping || "";
  if (field === "fullPinyin") return station.fullPinyin || station.pinyin || "";
  if (field === "pinyin") return station.pinyin || "";
  if (field === "name") return station.name;
  return station.fullPinyin || station.pinyin || station.name;
}

interface SpellingReportDialogProps {
  open: boolean;
  city: string;
  cityName?: string;
  lineId?: string;
  station: Station | undefined;
  inputMethod?: InputMethod;
  onClose: () => void;
}

export default function SpellingReportDialog({
  open,
  city,
  cityName,
  lineId,
  station,
  inputMethod,
  onClose,
}: SpellingReportDialogProps) {
  const titleId = useId();
  const [field, setField] = useState<SpellingReportField>("fullPinyin");
  const [suggestedValue, setSuggestedValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open || !station) return;
    setField(inputMethod === "jyutping" ? "jyutping" : "fullPinyin");
    setSuggestedValue("");
    setNote("");
    setError("");
    setSubmitting(false);
    setDone(false);
  }, [open, station, city, inputMethod]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!mounted || !open || !station) return null;

  const currentValue = currentForField(station, field);
  const fieldOptions = FIELD_OPTIONS.filter(
    (option) => option.value !== "jyutping" || Boolean(station.fullJyutping)
  );

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const suggested = suggestedValue.trim();
    if (!suggested) {
      setError("请填写建议写法");
      return;
    }
    if (suggested === currentValue.trim()) {
      setError("建议写法需要与当前展示不同");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await submitSpellingReport({
        city,
        stationName: station.name,
        lineId: lineId || undefined,
        field,
        currentValue,
        suggestedValue: suggested,
        note: note.trim() || undefined,
        context: {
          page: "play",
          inputMethod,
        },
      });
      setDone(true);
    } catch (err) {
      if (err instanceof LeaderboardApiError) {
        setError(err.message);
      } else {
        setError("提交失败，请稍后重试");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="spelling-report-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        className="spelling-report-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="spelling-report-kicker" aria-hidden="true">
          SPELLING · 拼音纠错
        </div>
        <h2 id={titleId}>拼写有误？</h2>
        <p>
          告诉我们当前站的拼音或站名哪里不对。建议写法必填，我们会人工核对后更新数据。
        </p>

        {done ? (
          <div className="spelling-report-success">
            <p>已收到反馈，谢谢！</p>
            <button type="button" className="primary" onClick={onClose}>
              关闭
            </button>
          </div>
        ) : (
          <>
            <div className="spelling-report-meta">
              <div>
                <span>城市</span>
                <b>{cityName || city}</b>
              </div>
              <div>
                <span>站点</span>
                <b>{station.name}</b>
              </div>
            </div>

            <fieldset className="spelling-report-fields">
              <legend>问题类型</legend>
              {fieldOptions.map((option) => (
                <label key={option.value}>
                  <input
                    type="radio"
                    name="spelling-field"
                    value={option.value}
                    checked={field === option.value}
                    onChange={() => setField(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>

            <label className="spelling-report-field">
              <span>现在是</span>
              <input type="text" value={currentValue} readOnly />
            </label>

            <label className="spelling-report-field">
              <span>
                建议改成 <em>*</em>
              </span>
              <input
                type="text"
                value={suggestedValue}
                onChange={(e) => setSuggestedValue(e.target.value)}
                placeholder={
                  field === "jyutping"
                    ? "如 gin1 nei4 dei6 sing4"
                    : field === "fullPinyin"
                    ? "如 chang ling pi"
                    : field === "pinyin"
                      ? "如 changlingpi"
                      : field === "name"
                        ? "正确站名"
                        : "正确写法"
                }
                autoComplete="off"
                autoFocus
                required
                maxLength={80}
              />
            </label>

            <label className="spelling-report-field">
              <span>补充说明（可选）</span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="如：官方英文站名 / 多音字依据"
                maxLength={200}
                rows={2}
              />
            </label>

            {error ? (
              <p className="spelling-report-error" role="alert">
                {error}
              </p>
            ) : null}

            <div className="spelling-report-actions">
              <button type="button" onClick={onClose} disabled={submitting}>
                取消
              </button>
              <button type="submit" className="primary" disabled={submitting}>
                {submitting ? "提交中…" : "提交反馈"}
              </button>
            </div>
          </>
        )}
      </form>
    </div>,
    document.body
  );
}
