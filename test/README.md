# Tests of the current behaviour

These tests pin what a page that loads `@amilabs/tags-store` observes: the
`localStorage` keys, the local edits, the requests to the tag service and what
the package does with their answers. They load the committed `lib/index.js`
under jsdom and use only its exports, `localStorage` and the requests a mocked
`fetch` records. Nothing here is part of the published package (`"files":
["lib"]`), and the build does not read this folder.

`test/` is a package of its own, with its own `package.json` and lock, so the
runner does not change the build's dependency tree.

## Running

From the repository's root:

```sh
docker run --rm --cpus 2 --memory 2g -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/w -w /w/test node:26.13.1 sh -c 'npm ci --no-audit --no-fund && npx jest'
```

Append `--json` to `npx jest` for a machine-readable report on stdout.

## Another bundle

`TAGS_STORE_BUNDLE`, set to an absolute path inside the container, makes every
test load that file instead of `lib/index.js`. It is used to run the tests
against a bundle built from edited sources, for example:

```sh
docker run --rm --cpus 2 --memory 2g -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -e TAGS_STORE_BUNDLE=/plant/lib/index.js -v "/path/to/other/checkout":/plant:ro \
  -v "$PWD":/w -w /w/test node:26.13.1 sh -c 'npm ci --no-audit --no-fund && npx jest --json'
```

## Layout

- `helpers/bundle.js` loads a fresh bundle per case (`loadBundle`), scripts
  the service's answers (`answer`), gives the sync options (`syncOptions`)
  and drains pending promises (`settle`).
- Each `*.test.js` file pins a group of behaviours; every `describe` title
  starts with the name of the behaviour it pins.
