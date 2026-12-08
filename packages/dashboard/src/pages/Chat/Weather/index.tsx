import { Sun, Cloud, CloudRain } from "lucide-react";
import { Card, Typography } from "@/ui";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useServerTimezone } from "../../../hooks/useServerTimezone";

interface WeatherItem {
  location: string;
  weather: string;
  temperature: number;
  date: string;
}

const styles = {
  container:
    "w-full max-w-[320px] overflow-hidden rounded-[var(--fn-radius-xl)] border-0 bg-gradient-to-br from-indigo-500 to-indigo-800 text-white shadow-lg",
  header: "flex items-start justify-between px-6 pt-5",
  location: "mb-1 text-[24px] font-semibold text-white",
  date: "text-[14px] text-white/80",
  mainWeather: "flex flex-col items-center pb-8 pt-6",
  tempContainer: "flex items-start leading-none",
  temperature: "text-[64px] font-bold leading-none text-white",
  degree: "mt-2 text-[24px] font-medium text-white",
  mainIcon: "mb-4 drop-shadow-[0_4px_4px_rgba(0,0,0,0.2)] [&_svg]:size-12",
  condition: "mt-2 text-[16px] font-medium text-white/90",
  forecast: "bg-white/10 px-6 py-4 backdrop-blur-md",
  forecastItem:
    "flex items-center justify-between border-b border-white/10 py-3 first:pt-1 last:border-b-0 last:pb-1",
  forecastDay: "w-[60px] text-[14px] text-white",
  forecastIcon: "text-[20px] text-white [&_svg]:size-5",
  forecastTemp: "w-10 text-right text-[14px] font-medium text-white",
};

const WeatherIcon = ({
  type,
  className,
}: {
  type: string;
  className?: string;
}) => {
  switch (type) {
    case "sunny":
      return <Sun className={className} />;
    case "rainy":
      return <CloudRain className={className} />;
    case "cloudy":
      return <Cloud className={className} />;
    default:
      return <Sun className={className} />;
  }
};

const getWeatherLabel = (type: string, t: (key: string) => string) => {
  switch (type) {
    case "sunny":
      return t("chat.weather.sunny");
    case "rainy":
      return t("chat.weather.rainy");
    case "cloudy":
      return t("chat.weather.cloudy");
    default:
      return type;
  }
};

function weatherDate(date: string, timeZone: string, lang: string): string {
  const raw = date.includes("T") ? date : `${date}T12:00:00Z`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(lang.startsWith("zh") ? "zh-CN" : "en-US", {
    timeZone,
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
  });
}

function weatherWeekday(date: string, timeZone: string, lang: string): string {
  const raw = date.includes("T") ? date : `${date}T12:00:00Z`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(lang.startsWith("zh") ? "zh-CN" : "en-US", {
    timeZone,
    weekday: "short",
  });
}

export default function Weather(props: {
  data: { content: Array<{ data: { output: string } }> };
}) {
  const { t, i18n } = useTranslation();
  const timeZone = useServerTimezone();
  const data = useMemo(() => {
    try {
      const content = props.data?.content;
      if (!content || content.length < 2) {
        return [];
      }
      const output = content[1]?.data?.output;
      if (!output) {
        return [];
      }
      return JSON.parse(JSON.parse(output));
    } catch {
      return [];
    }
  }, [props.data.content]);

  if (!data?.length) return null;
  const current = data[0] as WeatherItem;
  const forecast = data.slice(1) as WeatherItem[];
  return (
    <Card
      className={styles.container}
      bordered={false}
      classNames={{ body: "p-0" }}
    >
      <div className={styles.header}>
        <div>
          <Typography.Text className={styles.location}>
            {current.location}
          </Typography.Text>
          <br />
          <Typography.Text className={styles.date}>
            {weatherDate(current.date, timeZone, i18n.language)}
          </Typography.Text>
        </div>
      </div>

      <div className={styles.mainWeather}>
        <WeatherIcon type={current.weather} className={styles.mainIcon} />
        <div className={styles.tempContainer}>
          <Typography.Text className={styles.temperature}>
            {current.temperature}
          </Typography.Text>
          <Typography.Text className={styles.degree}>°C</Typography.Text>
        </div>
        <Typography.Text className={styles.condition}>
          {getWeatherLabel(current.weather, t)}
        </Typography.Text>
      </div>

      <div className={styles.forecast}>
        {forecast.map((item: WeatherItem, index: number) => (
          <div key={index} className={styles.forecastItem}>
            <Typography.Text className={styles.forecastDay}>
              {weatherWeekday(item.date, timeZone, i18n.language)}
            </Typography.Text>
            <WeatherIcon type={item.weather} className={styles.forecastIcon} />
            <Typography.Text className={styles.forecastTemp}>
              {item.temperature}°
            </Typography.Text>
          </div>
        ))}
      </div>
    </Card>
  );
}
