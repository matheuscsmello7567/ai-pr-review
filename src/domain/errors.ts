/** A bad input in the workflow file. The action fails and says which input. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}
