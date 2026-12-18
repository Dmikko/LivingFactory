# n8n Lab workflows and evidence

This directory is ready for the separately supplied Lab files. No Lab workflow or execution evidence has been received yet. The [exam workflows](../../../workflows/exam) and the [verified exam evidence](../../cloud-exam.md#evidence-matrix) are maintained independently.

## Add a Lab workflow

1. Create a subdirectory for the Lab and place the importable workflow in `workflow.json`. Export it inactive. Preserve the node graph and workflow settings needed to reproduce the Lab. Replace instance-specific addresses with placeholders where practical, and include only portable credential references by name.
2. Add a `README.md` for the Lab with its purpose, setup, safe input, expected output and any actual execution evidence. Record the observed trigger, date, run reference and result. Label a fixture or dry run explicitly. Put supporting, reviewed screenshots or excerpts in the same subdirectory.
3. Before adding files to Git, check workflow settings and parameters, screenshots, logs and examples for credentials, session material and private input. Keep raw or private evidence outside the repository. Check that the JSON parses, references resolve and the export imports inactive into an isolated n8n workspace. Validate execution only within the Lab’s approved scope.
4. Link each reviewed Lab below. Keep its evidence separate from the exam acceptance cases and keep the original run references as provenance.

## Lab index

Awaiting the supplied files. This index will link reviewed Lab folders once they are added.
