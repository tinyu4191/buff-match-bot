import * as book from './book.js';
import * as setup from './setup.js';

export const commands = new Map([book, setup].map((c) => [c.data.name, c]));
export const commandData = [...commands.values()].map((c) => c.data);
