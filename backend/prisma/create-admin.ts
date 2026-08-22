import 'dotenv/config';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { stdin, stdout } from 'node:process';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, RoleName } from '../generated/prisma/client';

/**
 * Creates the first senior-management account on an empty database.
 *
 * Both seeds refuse to run in production — correctly, since they create eight
 * accounts on a password printed in the README. That left a real deployment
 * with no way in at all: the Staff screen creates accounts, but only for
 * someone already signed in as senior management, and on a fresh database
 * nobody is.
 *
 * This is the only account script that runs in production, and it does exactly
 * one job. It refuses once any account exists, so it cannot be used later to
 * mint an administrator around the checks the API enforces — after the first
 * account, accounts are made on the Staff screen and nowhere else.
 *
 *   pnpm admin:create                        prompts for everything
 *   pnpm admin:create ada@example.com "Ada"  prompts for the password only
 *
 * The password is never read from an argument: arguments land in shell history
 * and in the process list, where anyone else on the host can read them. On a
 * terminal it is typed without echo. With stdin piped, the four answers are
 * read as lines, for provisioning that has to run unattended.
 */
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const MIN_PASSWORD_LENGTH = 8;

const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const BACKSPACE = '\u007f';

// Arrow keys and friends arrive as escape sequences. Dropped whole, so their
// letters never end up inside a password.
const ESCAPE_SEQUENCE = /\u001b\[[0-9;]*[A-Za-z]|\u001b./g;

/**
 * Reads one answer from the terminal, echoing it unless `hidden`.
 *
 * Hand-rolled rather than readline, because readline holds stdin for the
 * lifetime of its interface: closing one to take raw control for the password
 * leaves the stream in a state where no further input arrives, and the prompt
 * hangs forever. One reader owns stdin here from first prompt to last.
 */
function askTty(label: string, hidden: boolean): Promise<string> {
  stdout.write(label);
  stdin.setRawMode(true);
  stdin.resume();

  const decoder = new StringDecoder('utf8');

  return new Promise((resolve, reject) => {
    let value = '';

    const finish = (settle: () => void) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      settle();
    };

    const onData = (chunk: Buffer) => {
      // A chunk is not a keystroke: a paste arrives as one, and a multi-byte
      // character can be split across two. Decode, then walk code points.
      const text = decoder.write(chunk).replace(ESCAPE_SEQUENCE, '');

      for (const char of text) {
        if (char === '\r' || char === '\n' || char === CTRL_D) {
          return finish(() => resolve(value));
        }
        if (char === CTRL_C) {
          return finish(() => reject(new Error('Cancelled.')));
        }
        if (char === BACKSPACE || char === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        // Remaining control bytes are not input.
        if (char < ' ') continue;

        value += char;
        // A hidden field echoes one asterisk per character rather than
        // nothing at all. A completely blank prompt gives no way to tell
        // typing from a hung terminal, and no way to notice that the keyboard
        // was on the wrong layout or that a key did not register — which ends
        // with an account whose password nobody knows. Length is the only
        // thing this leaks, and it is worth that.
        stdout.write(hidden ? '*' : char);
      }
    };

    stdin.on('data', onData);
  });
}

/** Reads every answer up front when stdin is a pipe rather than a terminal. */
function readPipedLines(): Promise<string[]> {
  return new Promise((resolve) => {
    const lines: string[] = [];
    const rl = createInterface({ input: stdin });
    rl.on('line', (line) => lines.push(line));
    rl.on('close', () => resolve(lines));
  });
}

async function main() {
  const existing = await prisma.user.count();
  if (existing > 0) {
    console.error(
      `Refusing to run: this database already has ${existing} account(s).\n` +
        'Create further accounts on the Staff screen, signed in as senior management.',
    );
    process.exitCode = 1;
    return;
  }

  const piped = stdin.isTTY ? null : await readPipedLines();
  let consumed = 0;
  const ask = async (label: string, { hidden = false } = {}) => {
    if (piped) {
      const line = piped[consumed++];
      if (line === undefined) {
        throw new Error(
          'Ran out of piped input. Expected email, full name, password, and ' +
            'password again, one per line.',
        );
      }
      return line;
    }
    return askTty(label, hidden);
  };

  const email = (process.argv[2] ?? (await ask('Email: '))).trim().toLowerCase();
  const fullName = (process.argv[3] ?? (await ask('Full name: '))).trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(`Not an email address: ${email}`);
  }
  if (fullName.length < 2) {
    throw new Error('Full name is required.');
  }

  const password = await ask('Password: ', { hidden: true });
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    );
  }
  const confirm = await ask('Confirm password: ', { hidden: true });
  if (password !== confirm) {
    throw new Error('The two passwords do not match.');
  }

  // The eight roles are fixed by the manual. This creates the one it needs, in
  // case the migration ran against an otherwise untouched database.
  const role = await prisma.role.upsert({
    where: { name: RoleName.SENIOR_MANAGEMENT },
    update: {},
    create: { name: RoleName.SENIOR_MANAGEMENT },
  });

  const user = await prisma.user.create({
    data: {
      email,
      fullName,
      passwordHash: await bcrypt.hash(password, 12),
      roleId: role.id,
      isActive: true,
    },
  });

  console.log(`\nCreated ${user.email} as SENIOR_MANAGEMENT.`);
  console.log(
    'Sign in and create the rest of the accounts on the Staff screen.',
  );
}

main()
  .catch((err: Error) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
