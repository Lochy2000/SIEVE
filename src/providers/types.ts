export interface ChoiceQuestion {
  type: "choice";
  instructions: string;
  /** option id -> description shown to the model */
  criteria: Record<string, string>;
}

export interface ScoreQuestion {
  type: "score";
  instructions: string;
  /** ordered level descriptions; the array length defines the scale (e.g. 5 entries = a 1-5 score) */
  criteria: string[];
}

export interface NoulQuestion {
  type: "noul";
  instructions: string;
}

export type SystemOneQuestion = ChoiceQuestion | ScoreQuestion | NoulQuestion;

export interface ChoiceAnswer {
  type: "choice";
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface ScoreAnswer {
  type: "score";
  /** A weighted expectation over the level probabilities, so it can be fractional (e.g. 3.325). */
  score: number;
  confidence: number;
  /** Keyed by stringified level index ("0", "1", ...), confirmed against the live Clef-flash API. */
  probabilities: Record<string, number>;
}

export interface NoulAnswer {
  type: "noul";
  noul: number;
}

export type SystemOneAnswer = ChoiceAnswer | ScoreAnswer | NoulAnswer;

export interface SystemOneRequest {
  state: string;
  questions: Record<string, SystemOneQuestion>;
}

export interface SystemOneResult {
  answers: Record<string, SystemOneAnswer>;
  usage: { inputTokens: number; outputTokens: number };
}

export interface SystemOneProvider {
  readonly name: string;
  readonly maxContextTokens: number;
  evaluate(request: SystemOneRequest): Promise<SystemOneResult>;
}

export interface SystemTwoRequest {
  systemPrompt: string;
  userContent: string;
}

export interface SystemTwoResult {
  content: string;
  usage: { inputTokens: number; outputTokens: number };
}

export interface SystemTwoProvider {
  readonly name: string;
  complete(request: SystemTwoRequest): Promise<SystemTwoResult>;
}
