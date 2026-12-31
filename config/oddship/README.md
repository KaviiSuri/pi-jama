# Oddship GenUI local changes

`bin/oddship` checks the pinned checkout against the base and each patch level, in order. It applies missing patches in place, without staging them. Keep published patches immutable: add the next numbered patch against the previous result. A checkout with other plugin edits stops setup. Preserve those edits before updating. `01-media` records the existing automatic preview customization.

To test against pi-jama's dependencies from the repository root:

```sh
sample=$(mktemp -d "$PWD/local/oddship-test.XXXXXX")
cp -R "$(bin/oddship)/." "$sample/"
(cd "$sample" && ../../node_modules/.bin/tsc --noEmit -p . && mise exec -- node --test test/{engine,cards}.mjs)
```

Check the web facet with a comparison of A (10 USD, self-service) and B (2 USD, managed). Select B. Click USD to bring B first. Press Enter twice to reverse then clear sorting. B's detail stays visible. `validate` should reject `Slider($x, 0, 2)` with `$x = 1` and `Text(fmt(100 / $x))` because zero is reachable. The validator samples up to 12 individual changes, not combinations or actions.
