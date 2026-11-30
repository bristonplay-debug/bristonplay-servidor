@echo off
cd /d "%~dp0."
echo inicio > "_dash.log"
call "%USERPROFILE%\Documents\bristonplay-painel\publicar_api.bat"
type "%USERPROFILE%\Documents\bristonplay-painel\_servidor.log" >> "_dash.log"
cd /d "%~dp0."
call enviar_painel.bat
type "_painel.log" >> "_dash.log"
echo FIM >> "_dash.log"
