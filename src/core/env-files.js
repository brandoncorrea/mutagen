/**
 * A project's .env files, which may hold live keys. They stay out of the
 * temp copy, which a killed run can leave behind, unless the config's
 * copyAnyway names them.
 */

/** .env and .env.*, in any case: some file systems read .ENV as .env. */
const ENV_NAME = /^\.env(\..*)?$/i
/** One that is shared to be filled in, and so holds no key: .env.example. */
const PLACEHOLDER_NAME = /\.(example|sample|template|dist)$/i

export function isEnvFile(name) {
  return ENV_NAME.test(name) && !PLACEHOLDER_NAME.test(name)
}
