import 'dotenv/config';
import { environmentProblems } from '../src/common/environment.guard';

/** Runs first in `start:hosted`, before migrations touch any database. Exits non-zero (and so stops the start) when staging is set up unsafely. */
const problems = environmentProblems();
if (problems.length) {
  console.error(`Refusing to start (APP_ENV=staging is not safe):\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
console.log(process.env.APP_ENV ? `environment check passed (${process.env.APP_ENV})` : 'environment check skipped (APP_ENV not set)');
