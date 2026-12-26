# Changelog

## [0.4.2](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.4.1...helen-mcp-app-v0.4.2) (2026-12-26)


### Bug Fixes

* **muse:** leave the list of tools to the server ([#15](https://github.com/chenhunghan/helen-mcp-app/issues/15)) ([962a76f](https://github.com/chenhunghan/helen-mcp-app/commit/962a76f663ad41202dea89ef8d13d4b74f7fd8c6))

## [0.4.1](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.4.0...helen-mcp-app-v0.4.1) (2026-12-25)


### Bug Fixes

* a refusal counts as soon as it begins, also when the rest is lost ([#13](https://github.com/chenhunghan/helen-mcp-app/issues/13)) ([d5622cc](https://github.com/chenhunghan/helen-mcp-app/commit/d5622cc14ea07dfbad170f127e3a9dfb2404528b))

## [0.4.0](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.3.1...helen-mcp-app-v0.4.0) (2026-12-25)


### Features

* ask Helen from Finland ([#11](https://github.com/chenhunghan/helen-mcp-app/issues/11)) ([e47ab79](https://github.com/chenhunghan/helen-mcp-app/commit/e47ab79fe68fd762c94c6d1ac57ef534a667c566))

## [0.3.1](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.3.0...helen-mcp-app-v0.3.1) (2026-12-25)


### Bug Fixes

* keep pages working when the first visitor leaves early ([#9](https://github.com/chenhunghan/helen-mcp-app/issues/9)) ([c4962f3](https://github.com/chenhunghan/helen-mcp-app/commit/c4962f35619225210489165c77c9d2e20072c60e))

## [0.3.0](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.2.1...helen-mcp-app-v0.3.0) (2026-12-25)


### Features

* assistants may use this in routines, and are told to be proactive ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))


### Bug Fixes

* ask for this server's PIN on every login link once somebody has logged in ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* count the right days when electricity use is asked for over several years ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* estimate only the days of this month that Helen sells the electricity ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* estimate the whole month when a new contract has begun but isn't listed yet, and say when one contract's fee isn't known ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* give each hour's own average on the days when the clocks change ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* go on after the encryption key couldn't be loaded once ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* keep the login when Helen says once that there were too many requests ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* keep working when the first visitor leaves while the encryption key loads ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* log in at Helen at most 4 times in any hour and 8 in any day, not almost twice as many ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* name the home, and say so, when Helen couldn't list every home and contract ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* name the months without costs, and never give a missing value as 0 ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* pause between two questions that follow each other at once ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* say that there are no costs on the first day after a contract ended ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* say that there's nothing for this month yet, instead of giving only last month's cost ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* say when a month's cost isn't complete yet ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* take the home whose street was given in full, when another one's begins the same ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))
* tell what electricity cost while Helen sold it, also after changing to another company ([57c3bc9](https://github.com/chenhunghan/helen-mcp-app/commit/57c3bc998aff8c7d2e0c3b7d5bbcb51e38377a1d))

## [0.2.1](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.2.0...helen-mcp-app-v0.2.1) (2026-12-23)


### Bug Fixes

* tell Muse what the token address is for ([#5](https://github.com/chenhunghan/helen-mcp-app/issues/5)) ([1024ff3](https://github.com/chenhunghan/helen-mcp-app/commit/1024ff366e514d8a96390e5d4fca6611dd94365f))

## [0.2.0](https://github.com/chenhunghan/helen-mcp-app/compare/helen-mcp-app-v0.1.0...helen-mcp-app-v0.2.0) (2026-12-23)


### Features

* show at once that a pressed button's answer is on its way ([#2](https://github.com/chenhunghan/helen-mcp-app/issues/2)) ([7b48a53](https://github.com/chenhunghan/helen-mcp-app/commit/7b48a531807226f9c516ce3c3a813d84391656ca))


### Performance Improvements

* log in to Helen about three seconds sooner ([7b48a53](https://github.com/chenhunghan/helen-mcp-app/commit/7b48a531807226f9c516ce3c3a813d84391656ca))


### Documentation

* make the project easier to find, and list releases in the MCP registry ([#4](https://github.com/chenhunghan/helen-mcp-app/issues/4)) ([57f4542](https://github.com/chenhunghan/helen-mcp-app/commit/57f4542fd0664e478ecdda838e44bc63cbacffd9))

## 0.1.0 (2026-12-23)


### Features

* add a client for Oma Helen and a probe of its sign-in ([9337edd](https://github.com/chenhunghan/helen-mcp-app/commit/9337eddc42064000aaed5d5cc63b7a2a9e7080b6))
* ask about your own electricity from any assistant ([59b6f1d](https://github.com/chenhunghan/helen-mcp-app/commit/59b6f1db8ce105edf687d91cfe65a584279d5df8))


### Bug Fixes

* follow what Oma Helen really answered to the probe ([c3d79ee](https://github.com/chenhunghan/helen-mcp-app/commit/c3d79ee7b15a6f8dd691aa37c15dccf75ed324ce))
