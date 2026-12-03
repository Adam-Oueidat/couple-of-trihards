"use client";

interface Props {
  analysis: string | null;
  analyzing: boolean;
  /** Disabled until the detail payload has arrived. */
  ready: boolean;
  onRun: () => void;
}

/**
 * The coach-analysis block. Presentational: the modal keeps the streaming
 * state and the request, because the stream writes into it token by token.
 */
export function AnalysisPanel({ analysis, analyzing, ready, onRun }: Props) {
  if (analysis === null) {
    return (
      <div>
        <button
          type="button"
          onClick={onRun}
          disabled={!ready}
          className="btn btn-primary"
        >
          Analyse with coach
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="border border-gray-700 bg-gray-800 rounded-[14px] p-4">
        <div className="flex items-center justify-between mb-2">
          <h3 className="label">Coach analysis</h3>
          {!analyzing && (
            <button
              type="button"
              onClick={onRun}
              className="btn btn-quiet btn-sm"
            >
              Re-run
            </button>
          )}
        </div>
        <div className="text-gray-200 text-sm whitespace-pre-wrap leading-relaxed">
          {analysis || (
            <span className="text-gray-500">Analysing your session…</span>
          )}
        </div>
      </div>
    </div>
  );
}
