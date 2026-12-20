import type { VisualTurn } from './ai-visual';
import type { PipelinePusher } from './sse-pipeline-types';

const marker =
  /^ {0,3}!\[[^\[\]\r\n]{0,160}\]\(wqn:(fig_[1-9][0-9]{0,2})\)[ \t]*\r?$/;
const prefix = /^ {0,3}(?:!|\x60{1,2}|~{1,2})?$/;

export function insertVisual(
  turn: VisualTurn,
  ref: string,
  pusher: PipelinePusher
) {
  const visual = turn.visuals.get(ref);
  if (!visual || turn.used.has(ref)) return false;
  turn.used.add(ref);
  pusher.closeSentence();
  pusher.emitVisual('visual.insert', {
    ...visual,
    occurrence_id: ++turn.occurrences,
  });
  return true;
}

// Retain only candidate lines. Ordinary text still streams before a newline.
export class VisualReferences {
  private pending = '';
  private passthrough = false;
  private fence = '';
  private fenceLine = false;

  constructor(
    private turn: VisualTurn,
    private pusher: PipelinePusher
  ) {}

  private complete(line: string, newline: string) {
    if (this.fenceLine) {
      const run = /^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)/.exec(line);
      if (run) {
        if (!this.fence) this.fence = run[1];
        else if (
          run[1][0] === this.fence[0] &&
          run[1].length >= this.fence.length &&
          !run[2].trim()
        )
          this.fence = '';
      }
    } else if (!this.fence) {
      const match = marker.exec(line);
      if (match) {
        if (
          this.turn.used.has(match[1]) ||
          insertVisual(this.turn, match[1], this.pusher)
        )
          return '';
        return '[插图不可用]' + newline;
      }
    }
    return line + newline;
  }

  push(delta: string, end = false) {
    let output = '';
    for (const line of delta.split(/(?<=\n)/)) {
      const newline = line.endsWith('\n');
      if (this.passthrough) {
        this.pusher.appendDelta(line);
        output += line;
      } else {
        this.pending += line;
        this.fenceLine = /^ {0,3}(?:\x60{3}|~{3})/.test(this.pending);
        if (newline) {
          const text = this.complete(this.pending.slice(0, -1), '\n');
          if (text) this.pusher.appendDelta(text);
          output += text;
          this.pending = '';
        } else if (
          this.pending.length > 256 ||
          (!this.fenceLine &&
            !prefix.test(this.pending) &&
            !(!this.fence && /^ {0,3}!\[/.test(this.pending)))
        ) {
          if (this.fenceLine && !this.fence)
            this.fence =
              this.pending.trimStart().match(/^(\x60+|~+)/)?.[1] ?? '';
          this.pusher.appendDelta(this.pending);
          output += this.pending;
          this.pending = '';
          this.passthrough = true;
        }
      }
      if (newline) {
        this.passthrough = false;
        this.fenceLine = false;
      }
    }
    if (end && this.pending) {
      const text = this.complete(this.pending, '');
      if (text) this.pusher.appendDelta(text);
      output += text;
      this.pending = '';
    }
    return output;
  }
}
