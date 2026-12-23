export type Problem =
  /** Helen didn't take the username and password */
  | "wrong-login"
  /** Nobody is signed in, or it's over and can't be renewed */
  | "signed-out"
  /** Helen refuses, limits, or asks for a captcha: nothing more is sent */
  | "stopped"
  /** Helen wants something more from the person after the password */
  | "extra-step"
  /** No answer, or Helen's own systems failed */
  | "no-answer"
  /** The person had no contract for that meter in that time */
  | "no-contract"
  /** An answer isn't as we know it */
  | "unexpected";

/** The message is always ours and never holds anything Helen wrote, so it can be shown to anyone. */
export class HelenError extends Error {
  readonly problem: Problem;

  constructor(problem: Problem, message: string) {
    super(message);
    this.name = "HelenError";
    this.problem = problem;
  }
}
