import hotToast from 'react-hot-toast';

export const toast: any = (message: string, options?: any) => {
  return hotToast(message, {
    id: message,
    ...options,
  });
};

toast.success = (message: string, options?: any) => hotToast.success(message, { id: message, ...options });
toast.error = (message: string, options?: any) => hotToast.error(message, { id: message, ...options });
toast.loading = (message: string, options?: any) => hotToast.loading(message, { id: message, ...options });
toast.info = (message: string, options?: any) => hotToast(message, { id: message, icon: 'ℹ️', ...options });
toast.dismiss = (id?: string) => hotToast.dismiss(id);
