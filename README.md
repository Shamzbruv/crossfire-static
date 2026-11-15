# crossfire-static
Static HTML site for CrossFire Worship Center — deployed to WordPress.com via GitHub integration.

Rebuild the homepage and Giving page stylesheet after changing their utility classes.

```sh
npx --yes tailwindcss@3.4.17 --input layout.input.css --output layout.css --content './index.html,./donate.integrated.html' --minify
```

Commit the generated stylesheet with the page changes. The pages load it from the
Crossfire Static theme directory on WordPress.
