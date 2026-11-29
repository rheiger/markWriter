import { Fragment, useMemo, useState } from 'react'
import { compareMarkdown, comparisonContext, type ComparisonSnapshot, type SourceLine } from '../lib/markdownComparison'
import type { AppConfig } from '../lib/preferences'
import { diskIssueMessage } from '../store/useAppStore'
import { Modal } from './Modal'
import './MarkdownComparison.css'

type Options = Pick<AppConfig, 'comparisonLayout' | 'comparisonScope'>

export function ComparisonOptions({ value, onChange }: { value: Options, onChange: (value: Options) => void }) {
  return <>
    <label>Comparison layout<select value={value.comparisonLayout}
      onChange={e => onChange({ ...value, comparisonLayout: e.target.value as Options['comparisonLayout'] })}>
      <option value="split">Side by side</option><option value="unified">Unified</option>
    </select></label>
    <label>Comparison range<select value={value.comparisonScope}
      onChange={e => onChange({ ...value, comparisonScope: e.target.value as Options['comparisonScope'] })}>
      <option value="context">Changes with context</option><option value="full">Full document</option>
    </select></label>
  </>
}

function Line({ line, kind }: { line: SourceLine, kind: 'removed' | 'added' | 'same' }) {
  return <div className={'comparison-line ' + kind}>
    <span className="comparison-sr">{kind} line {line.number}</span>
    <span className="comparison-number" aria-hidden="true">
      {kind === 'removed' ? '−' : kind === 'added' ? '+' : ''}{line.number}
    </span>
    <span><code>{line.text}</code><small className="comparison-ending">{line.ending}</small></span>
  </div>
}

export function MarkdownComparison({ snapshot, defaults, onClose, fallbackFocus }: {
  snapshot: ComparisonSnapshot, defaults: Options, onClose: () => void, fallbackFocus: () => void
}) {
  const [options, setOptions] = useState<Options>(defaults)
  const result = useMemo(() => compareMarkdown(snapshot.original, snapshot.current), [snapshot])
  const split = options.comparisonLayout === 'split'
  return <Modal title={'Markdown comparison — ' + snapshot.title} onClose={onClose} fallbackFocus={fallbackFocus}>
    <p>Read-only snapshot of revision {snapshot.revision}. Close and reopen to compare the latest edit with its saved Markdown.</p>
    {snapshot.diskIssue && <p>{diskIssueMessage(snapshot.diskIssue)} This comparison uses the captured saved baseline.</p>}
    {snapshot.recoveryConflict && <p>This is a recovered copy.</p>}
    <div className="comparison-options"><ComparisonOptions value={options} onChange={setOptions} /></div>
    {'message' in result ? <p role="status">{result.message}</p> : <>
      {!result.changed && <p role="status">No changes.</p>}
      {(result.changed || options.comparisonScope === 'full' && result.rows.length > 0) &&
        <div className="comparison-scroll" tabIndex={0} role="region" aria-label="Raw Markdown differences">
          <table className="comparison-table">
            <thead><tr>{split ? <><th>Saved Markdown</th><th>Current Markdown</th></> : <th>Saved (−) and current (+) Markdown</th>}</tr></thead>
            <tbody>{(options.comparisonScope === 'full' ? result.rows : comparisonContext(result.rows)).map((row, index) => {
              if (typeof row === 'number') return <tr key={index}><td className="comparison-gap" colSpan={split ? 2 : 1}>{row} unchanged {row === 1 ? 'line' : 'lines'} hidden</td></tr>
              if (split) return <tr key={index}>
                <td>{row.saved && <Line line={row.saved} kind={row.changed ? 'removed' : 'same'} />}</td>
                <td>{row.current && <Line line={row.current} kind={row.changed ? 'added' : 'same'} />}</td>
              </tr>
              return <Fragment key={index}>
                {row.changed && row.saved && <tr><td><Line line={row.saved} kind="removed" /></td></tr>}
                {row.current && <tr><td><Line line={row.current} kind={row.changed ? 'added' : 'same'} /></td></tr>}
              </Fragment>
            })}</tbody>
          </table>
        </div>}
    </>}
    <div className="dialog-actions"><button onClick={onClose}>Close</button></div>
  </Modal>
}
