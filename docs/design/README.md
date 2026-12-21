# Проектная документация ПРИС - ИС "Последняя линия"

Комплект проектной документации по дисциплине "Проектирование информационных систем" (ПРИС) для игровой обучающей системы "Последняя линия", связанной с курсом "Методы оптимизации" (Университет ИТМО).

- Основной проектный документ: [design-document.md](design-document.md)
- Репозиторий проекта: [https://github.com/KovalevRu/slime-game](https://github.com/KovalevRu/slime-game)
- Рабочая версия (GitHub Pages): [https://kovalevru.github.io/slime-game/](https://kovalevru.github.io/slime-game/)
- Геймдизайн-документ (МО): [../../GDD.md](../../GDD.md)

## Содержание `design-document.md`

1. [Замысел (идея)](design-document.md#1-замысел-идея) - проблема, ценностное предложение, отличие от аналогов, границы системы, связь с курсом МО.
2. [Заинтересованные стороны](design-document.md#2-заинтересованные-стороны) - роли и цели (игрок, преподаватель, куратор, администратор).
3. [Требования, ограничения и матрица трассируемости](design-document.md#3-требования-ограничения-и-матрица-трассируемости) - `FR-01..FR-16`, `NFR-01..NFR-10`, ограничения/допущения, матрица трассируемости.
4. [Схема оптимизации](design-document.md#4-схема-оптимизации-интеграция-с-курсом-методы-оптимизации) - математические постановки 4 связанных методов и порог `η >= 78%`.
5. [Моделирование бизнес-процессов (BPMN 2.0)](design-document.md#5-моделирование-бизнес-процессов-bpmn-20-as-is-и-to-be) - AS-IS, TO-BE и таблица метрик.
6. [Архитектура системы (C4 Model)](design-document.md#6-архитектура-системы-c4-model-уровни-1-4) - уровни L1-L4 и ADR.
7. [Детальное проектирование (UML 2.5)](design-document.md#7-детальное-проектирование-uml-25) - диаграммы классов, развертывания, последовательности и состояний.
8. [Проектирование данных и пользовательских интерфейсов](design-document.md#8-проектирование-данных-и-пользовательских-интерфейсов) - ER-модель, JSON-схема `slime-game.endurance.v1` и 4 скриншота UI.
9. [Проектирование игровой и обучающей составляющей](design-document.md#9-проектирование-игровой-и-обучающей-составляющей) - учебные цели, игровой цикл, 4 этапа *Endurance*, обратная связь, оценка `S-F`, анти-чит.
10. [Тестирование, управление рисками и критерии приемки](design-document.md#10-тестирование-управление-рисками-и-критерии-приемки) - карта 13 автотестов, реестр рисков, критерии приемки.
11. [План реализации и распределение ролей](design-document.md#11-план-реализации-и-распределение-ролей) - 6 этапов и распределение ролей.
12. [Глоссарий и источники](design-document.md#12-глоссарий-и-источники) - словарь терминов, стандарты и ссылки.

## Каталог диаграмм и иллюстраций

Все диаграммы хранятся в двух форматах: исходники Mermaid (`.mmd`) и изображения (`.png`).

| № | Название | Нотация | Исходник (`.mmd`) | Изображение (`.png`) |
|---|---|---|---|---|
| Рис. 1 | Высокоуровневая схема конвейера 4 методов оптимизации | Flowchart | [01-optimization-pipeline.mmd](diagrams/src/01-optimization-pipeline.mmd) | [01-optimization-pipeline.png](diagrams/img/01-optimization-pipeline.png) |
| Рис. 2 | Бизнес-процесс "Как есть" (AS-IS) | BPMN 2.0 | [02-bpmn-as-is.mmd](diagrams/src/02-bpmn-as-is.mmd) | [02-bpmn-as-is.png](diagrams/img/02-bpmn-as-is.png) |
| Рис. 3 | Бизнес-процесс "Как будет" (TO-BE) | BPMN 2.0 | [03-bpmn-to-be.mmd](diagrams/src/03-bpmn-to-be.mmd) | [03-bpmn-to-be.png](diagrams/img/03-bpmn-to-be.png) |
| Рис. 4 | Контекстная диаграмма системы | C4 Level 1 | [04-c4-context.mmd](diagrams/src/04-c4-context.mmd) | [04-c4-context.png](diagrams/img/04-c4-context.png) |
| Рис. 5 | Диаграмма контейнеров | C4 Level 2 | [05-c4-containers.mmd](diagrams/src/05-c4-containers.mmd) | [05-c4-containers.png](diagrams/img/05-c4-containers.png) |
| Рис. 6 | Диаграмма компонентов SPA-приложения | C4 Level 3 | [06-c4-components.mmd](diagrams/src/06-c4-components.mmd) | [06-c4-components.png](diagrams/img/06-c4-components.png) |
| Рис. 7 | Диаграмма уровня кода (`OptimizationSolvers`) | C4 Level 4 | [07-c4-code.mmd](diagrams/src/07-c4-code.mmd) | [07-c4-code.png](diagrams/img/07-c4-code.png) |
| Рис. 8 | Диаграмма классов доменной модели и солверов | UML 2.5 (Class) | [08-uml-class.mmd](diagrams/src/08-uml-class.mmd) | [08-uml-class.png](diagrams/img/08-uml-class.png) |
| Рис. 9 | Диаграмма развертывания | UML 2.5 (Deployment) | [09-uml-deployment.mmd](diagrams/src/09-uml-deployment.mmd) | [09-uml-deployment.png](diagrams/img/09-uml-deployment.png) |
| Рис. 10 | Диаграмма последовательности цикла смены | UML 2.5 (Sequence) | [10-uml-sequence.mmd](diagrams/src/10-uml-sequence.mmd) | [10-uml-sequence.png](diagrams/img/10-uml-sequence.png) |
| Рис. 11 | Диаграмма состояний игровой сессии | UML 2.5 (State Machine) | [11-uml-state.mmd](diagrams/src/11-uml-state.mmd) | [11-uml-state.png](diagrams/img/11-uml-state.png) |
| Рис. 12 | Логическая модель данных (`slime-game.endurance.v1`) | ER / JSON Schema | [12-data-model.mmd](diagrams/src/12-data-model.mmd) | [12-data-model.png](diagrams/img/12-data-model.png) |
| Рис. 13 | Игровой цикл, 4 этапа *Endurance* и обратная связь | Gameplay Loop | [13-game-loop.mmd](diagrams/src/13-game-loop.mmd) | [13-game-loop.png](diagrams/img/13-game-loop.png) |
| Рис. 14-17 | Скриншоты актуального UI (3D-меню, HUD, пульт 01, Post-Mortem) | Live UI Capture | - | [screenshots/](screenshots/) |

## История версий документации

| Версия | Дата | Изменения |
|---|---|---|
| `1.0` | 2026-12 | Базовая концепция и ГДД (`GDD.md`) для прототипа 4 методов оптимизации |
| `2.0` | 2026-12 | Ручной режим без защиты от дурака, физика аварий, порог `78%`, динамические волны, 3D-меню и презентация |
| `3.0` | 2026-12 | Проектный документ ПРИС (`design-document.md`, 12 разделов) под единый режим *Endurance* (`seed`, чекпоинты `localStorage`, 13 диаграмм + 4 скриншота UI) |
