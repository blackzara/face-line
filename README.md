# Face-line

인물 사진을 보정하고 연필 스케치, 단색 각인용 SVG, 문구와 테두리가 포함된 도장을 만드는 독립형 웹 앱입니다. 사진 분석과 이미지 처리는 브라우저에서 실행합니다.

## 로컬 실행

Python 3이 있으면 저장소 루트에서 다음 명령으로 공개 폴더만 제공합니다.

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory public
```

브라우저에서 [Face-line](http://127.0.0.1:8000/faceline.html)을 엽니다. HTML을 파일로 직접 열면 모듈과 모델 로딩이 제한될 수 있습니다.

Node.js로 실행하려면 [server.js](server.js)의 IP를 PC에 할당된 주소 또는 `127.0.0.1`로 맞추고 `node server.js`를 실행합니다. 기본 설정의 접속 주소는 `http://192.168.0.9:8080/`입니다. `/index.html`과 `/faceline.html`로도 같은 화면을 열 수 있습니다.

## 사용 방법

1. **사진**에서 AI 준비가 끝나면 사진을 선택하고 전체 또는 얼굴 부위별로 보정합니다.
2. **연필 스케치**에서 선과 명암을 조절합니다.
3. **각인용 SVG**에서 선 추출 기준과 잉크 색을 선택합니다.
4. **도장**에서 이미지, 테두리와 문구를 배치하고 PNG 또는 SVG로 내보냅니다.

SVG는 편집 이미지의 잉크 픽셀을 가로 구간으로 묶어 생성합니다. 확대 시 경계에 계단 모양이 보일 수 있습니다.

## 소스 구성

| 위치 | 역할 |
| --- | --- |
| [public/faceline.html](public/faceline.html) | 화면과 앱 진입점 |
| [public/css](public/css/) | 반응형 레이아웃, 뷰어와 편집 버튼 |
| [public/js/main.js](public/js/main.js) | 사진 입력, 탭 전환과 이벤트 연결 |
| [public/js/core](public/js/core/) · [config](public/js/config/) | 편집 상태, 화면 요소와 설정 |
| [public/js/engines](public/js/engines/) | AI 분석, 마스크, 사진 보정, 스케치, 지우개와 도장 |
| [public/js/ui](public/js/ui/) | 레이어 편집, 슬라이더와 터치 조작 |
| [public/js/exporter.js](public/js/exporter.js) | PNG 및 SVG 파일 생성 |
| [public/ai](public/ai/) · [dist](public/dist/) | MediaPipe 모델과 실행 파일, HEIC 변환기 |

정적 배포 시 `public/` 내부의 상대 경로를 유지합니다. 로컬 사진 폴더와 설치된 의존성은 저장소에서 제외합니다.
