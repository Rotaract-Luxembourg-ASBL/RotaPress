// Stand-in for the GitHub CLI in tests: prints its arguments and what it read on
// standard input, so a test can prove a secret never appears on the command line.
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;
process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), input }));
