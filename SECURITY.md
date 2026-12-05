# Security policy

Files opens documents, images, archives and spreadsheets that other people made. Anything that lets such a file do more than be read is a security issue, and so is anything that sends a user's data off their device.

## Reporting a vulnerability

Report privately through GitHub: on the repository page, open **Security → Report a vulnerability**. Please do not open a public issue for a vulnerability.

Include the affected version, the browser, what happens, and a synthetic file that reproduces it. Do not attach real documents or photos; they contain other people's data. If a file is needed, make one that shows the problem and nothing else.

You will get an acknowledgement within seven days. Fixes for confirmed issues are released as soon as they are ready, with credit in the changelog unless you prefer otherwise.

## In scope

- A file that runs script in the page, loads anything from the network, or escapes the Content Security Policy (for example through SVG, PDF links or annotations, HTML in spreadsheet cells, or file names).
- Any network request that carries file contents, file names, extracted text, or data derived from them.
- Archive extraction that writes outside the chosen folder, follows links, or ignores the documented size, ratio and count limits.
- Removing a PDF password without the password, or removing restrictions with only the open password.
- Metadata that survives "Remove photo metadata" while the result check says it is gone.
- CSV or TSV output that a spreadsheet would execute as a formula while "Protect against formulas" is on.
- Resource exhaustion that the documented limits fail to stop (decompression bombs, huge image dimensions, pathological PDFs).

## Out of scope

- Files that crash the tab by using more memory than the browser allows, when the input is within the documented limits but genuinely large. These are welcome as ordinary bug reports.
- Malware inside files. Files never runs or opens programs, and it does not claim to scan for malware.
- Browser extensions or other software on the user's device reading the page.
- Problems in a self-hosted copy that come from the host's own configuration, such as a missing or weakened Content Security Policy header.

## Supported versions

The latest release receives security fixes.
