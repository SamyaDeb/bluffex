// What a table page plays against: the practice mock or the on-chain adapter. Both give the
// same view model; neither lets the page decide anything.
import type { ActionKind, TableView } from "./types";

export interface GameSource {
  subscribe(fn: () => void): () => void;
  getView(): TableView;
  /** Resolves once the table state shows the action; rejects if it was refused. */
  act(kind: ActionKind): Promise<void>;
  /** Cash Out (doc 02): lock with the next action this street (true) or hold (false). */
  setCashOut?(on: boolean): void;
}
