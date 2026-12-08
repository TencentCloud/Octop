/* Public surface of the dashboard's UI kit.
 *
 * Every control is implemented locally on Tailwind design tokens (`--fn-*`),
 * react-hook-form (forms), TanStack Table (data grids) and zustand-backed
 * overlay hosts. The exported names mirror the previous component API so page
 * code stays declarative, while nothing here depends on Ant Design. */

export {
  Button,
  type ButtonProps,
  type ButtonType,
  type ButtonSize,
} from "./components/button";
export {
  Input,
  InputNumber,
  TextArea,
  Password,
  Search,
  type InputProps,
  type InputRef,
  type InputNumberProps,
  type TextAreaProps,
  type SearchProps,
} from "./components/input";
export {
  Select,
  Option,
  OptGroup,
  type SelectProps,
  type SelectOption,
  type DefaultOptionType,
} from "./components/select";
export { AutoComplete } from "./components/controls";
export {
  Form,
  FormItem,
  FormList,
  FormErrorList,
  FormProvider,
  useForm,
  useFormWatch,
  useFormInstance,
  type FormInstance,
  type FormProps,
  type FormItemProps,
  type FormRule,
  type Rule,
  type FieldError,
  type NamePath,
  type FormListField,
  type FormListOperation,
} from "./components/form";
export {
  Table,
  type TableProps,
  type AntColumnType,
  type TableColumnsType,
  type ColumnsType,
  type ColumnType,
  type ColumnGroupType,
  type TablePaginationConfig,
  type TableRowSelection,
  type ExpandableConfig,
  type SortOrder,
} from "./components/table";
export { Pagination, type PaginationProps } from "./components/pagination";
export {
  Modal,
  modal,
  ModalProvider,
  useModal,
  type ModalProps,
  type ModalFuncProps,
} from "./components/modal";
export { Drawer, type DrawerProps } from "./components/drawer";
export {
  Tooltip,
  Popover,
  Popconfirm,
  Dropdown,
  type TooltipProps,
  type PopoverProps,
  type PopconfirmProps,
  type DropdownProps,
  type MenuProps,
  type MenuItemType,
} from "./components/overlay";
export {
  Typography,
  Tag,
  Space,
  Divider,
  Card,
  Empty,
  Avatar,
  Badge,
  Descriptions,
  List,
  Steps,
  Image,
  Layout,
  type TagProps,
  type CardProps,
  type SpaceProps,
  type StepItem,
  type DescriptionsItem,
} from "./components/display";
export { Alert, Spin, Skeleton, Progress, Result } from "./components/feedback";
export {
  Tabs,
  Segmented,
  Collapse,
  type TabItem,
  type SegmentedOption,
  type CollapseItem,
} from "./components/navigation";
export {
  Switch,
  Checkbox,
  Radio,
  Slider,
  ColorPicker,
  DatePicker,
  TimePicker,
  Upload,
  type CheckboxProps,
  type RadioProps,
  type UploadFile,
  type AggregationColor,
} from "./components/controls";
export {
  Tree,
  TreeSelect,
  type TreeDataNode,
  type TreeProps,
  type TreeSelectProps,
} from "./components/tree";
export { Tour, type TourProps, type TourStepProps } from "./components/tour";
export {
  App,
  ConfigProvider,
  theme,
  type AppProps,
  type ConfigProviderProps,
} from "./components/providers";
export { message, notification } from "./components/toast";
export { cn } from "./lib/utils";
