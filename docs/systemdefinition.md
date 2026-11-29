# System Definition

## Project Name
Maywater — a play on [Mayland](https://www.mayland.dk/), the Danish calendar brand whose paper calendars inspired this layout. Maywater is an independent hobby project, not affiliated with Mayland.

## Philosophy
Maywater is a personal hobby project to create a simple web component that visualizes calendar months in a traditional Danish style. The aim is to restore an overview of working days and month structure in a format that feels familiar and useful for everyday planning.

## Purpose
The system provides a lightweight calendar experience for viewing one or more months in a clear visual format. It is designed to help users understand work days remaining in the current month and to preserve the traditional Danish calendar style that is often lost in modern digital layouts.

## Target Users
The calendar is intended for people who use desktop, laptop, tablet, mobile, or paper displays to plan work and create a quick monthly overview.

## Use Cases
- View a monthly calendar in a traditional Danish visual style.
- Understand which days are working days and which days are non-working days.
- See special days such as Christmas, New Year, Easter, Pentecost, and selected national holidays in Denmark.
- Navigate backwards or forwards through time and return to the current date.

## Functional Requirements
The system displays one or more full months as a suitable calendar section, responding to screen size, orientation, and display ratio.

The calendar must:
- Show days in a month-based layout.
- Visually distinguish Saturdays as partially marked non-working days.
- Visually distinguish Sundays and other non-working days as fully marked or greyed out.
- Display names for special holidays and observance days.
- Provide rudimentary navigation for moving one month backward, one month forward, and returning to the current month.

## Data Objects
The system includes calendar days, month sections, special days, national holidays, and definitions of working and non-working days. The initial focus is Denmark, with the possibility of extending support to additional country-specific observance rules.

## Business and Design Context
The underlying design should be clear, simple, and print-friendly. It should favor a standalone web component built with modern browser technologies and W3C-compatible standards, avoiding unnecessary framework complexity.

## Technical Direction
The system should be implemented as a standalone, framework-free web component using browser-native technologies where possible. The UI should be responsive and work across common hardware and screen sizes without requiring a build system or external runtime.

## Mockup Image

![Calendar mockup](./mockup.png)


        December 2027
|------|--------------------|
| T  1 |                    |
| S 19 |                    |
| S 20 |                    |
| M 21 |                 52 |
| F 25 | Boxing day         |
|------|--------------------|
       20 work days 

## Constraints
- The first draft focuses on a Danish calendar structure.
- The component should remain lightweight and easy to maintain.
- Special days should be visually recognizable without overcrowding the layout.

## Success Criteria
The project is successful if the calendar is easy to read, visually consistent with a traditional Danish month overview, and usable across common display environments.


