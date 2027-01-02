## Documentation

Aim for 80% compliance with ASD-STE100 across the documentation.
Use the terms in the [glossary](GLOSSARY.md). Use short sentences
and the active voice. Use approved words and meanings, technical names, and
technical verbs. Use at most 20 words for an instruction and 25 for a
description. Use one instruction per numbered step. Give the necessary
conditions before the steps. Give the results after the steps.

## Agent skills

Follow the [Skillsaw setup](README.md#skillsaw-setup) in a fresh checkout.
Keep Skillsaw pages in the repository for local preview.

<!-- skillsaw:start -->
## skillsaw skills

This repo uses the skillsaw skills. Each skill is a folder with a `SKILL.md` file.

- Skills: `.agents/skills/<name>/SKILL.md`. Read the file of a skill before you do its task.
- Rules: `.agents/rules/*.md`. Obey each rule in all work.
- Procedures: `.agents/procedures/*.md`. Read one only when a skill names it.
- Each skill starts with an interview. Ask only the questions that the repo does not answer.
- After an install, do the `.agents/skills/configure/SKILL.md` skill one time: it sets the
  livery, the folders and the issue tracker of the repo.
<!-- skillsaw:end -->
